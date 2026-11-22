import * as cheerio from "cheerio";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { BROWSER_UA, webSearch } from "@/lib/search";
import { hostOf } from "./html";

/** Hosts that are never a company's own site (job boards, ATSs, social, data sites). */
const NOT_COMPANY = [
  "linkedin.com", "indeed.com", "glassdoor.com", "ziprecruiter.com", "monster.com", "simplyhired.com", "dice.com",
  "greenhouse.io", "lever.co", "ashbyhq.com", "myworkdayjobs.com", "workday.com", "smartrecruiters.com", "workable.com",
  "bamboohr.com", "recruitee.com", "jobvite.com", "icims.com", "breezy.hr", "teamtailor.com", "personio.de", "personio.com",
  "jazzhr.com", "applytojob.com", "rippling.com", "gem.com", "wellfound.com", "angel.co", "ycombinator.com",
  "workatastartup.com", "remotive.com", "remoteok.com", "remoteok.io", "weworkremotely.com", "himalayas.app",
  "arbeitnow.com", "simplify.jobs", "builtin.com", "levels.fyi", "crunchbase.com", "wikipedia.org", "zoominfo.com",
  "rocketreach.co", "apollo.io", "comparably.com", "owler.com", "pitchbook.com", "bloomberg.com", "forbes.com",
  "facebook.com", "instagram.com", "twitter.com", "x.com", "youtube.com", "tiktok.com", "reddit.com", "medium.com",
  "github.com", "gitlab.com", "google.com", "bing.com", "duckduckgo.com", "yahoo.com", "apple.com", "play.google.com",
  "trustpilot.com", "yelp.com", "bbb.org", "dnb.com", "craft.co", "tracxn.com", "cbinsights.com", "glassdoor.co.uk",
  "indeed.co.uk", "jooble.org", "careerbuilder.com", "talent.com", "adzuna.com", "jobright.ai", "otta.com", "welcometothejungle.com",
];

const isNotCompany = (host: string) => NOT_COMPANY.some((d) => host === d || host.endsWith(`.${d}`));

/** "careers.stripe.com" -> "stripe.com". Strips common subdomains only (no public-suffix list). */
export function siteDomain(host: string): string {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  // shortcut: tiny second-level-suffix list instead of the public suffix list; add suffixes as users hit them.
  const twoLevel = parts.length >= 3 && /^(co|com|net|org|ac|gov|edu)\.[a-z]{2}$/.test(parts.slice(-2).join("."));
  return parts.slice(twoLevel ? -3 : -2).join(".");
}

/** Tokens of a company name used to sanity-check a domain ("Acme Robotics, Inc." -> ["acme","robotics"]). */
export function nameTokens(company: string): string[] {
  return company
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\b(inc|llc|ltd|limited|corp|corporation|co|company|gmbh|sa|ag|plc|group|holdings|technologies|technology|labs|the)\b\.?/g, " ")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

/** stripe.com for "Stripe", acmerobotics.com for "Acme Robotics" (not stripecommunity.com). */
const exactName = (domain: string, company: string) => {
  const label = domain.split(".")[0].replace(/-/g, "");
  const tokens = nameTokens(company);
  return label === tokens.join("") || label === tokens[0];
};

const domainMatchesName = (domain: string, company: string) => {
  const label = domain.split(".")[0].replace(/-/g, "");
  const tokens = nameTokens(company);
  return tokens.length > 0 && (tokens.some((t) => t.length >= 3 && label.includes(t)) || label === tokens.join(""));
};

/** Body plus the URL we ended up at (ATS boards often redirect to the company's own careers page). */
async function fetchPage(url: string, json = false): Promise<{ text: string; url: string } | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": BROWSER_UA, Accept: json ? "application/json" : "text/html,*/*" },
      redirect: "follow",
      signal: AbortSignal.timeout(12_000),
    });
    return res.ok ? { text: await res.text(), url: res.url } : null;
  } catch {
    return null;
  }
}
const fetchText = async (url: string, json = false) => (await fetchPage(url, json))?.text ?? null;

/** First off-ATS link in some HTML that plausibly is the company site. */
function companyLinkIn(html: string, company: string): string | null {
  const $ = cheerio.load(html);
  const counts = new Map<string, number>();
  $("a[href]").each((_, el) => {
    const h = hostOf($(el).attr("href") ?? "");
    if (h && !isNotCompany(h)) counts.set(siteDomain(h), (counts.get(siteDomain(h)) ?? 0) + 1);
  });
  // Exact name first, then .com (stripe.com over stripe.dev), then most-linked.
  const exact = (h: string) => Number(exactName(h, company));
  const ranked = [...counts]
    .filter(([h]) => domainMatchesName(h, company))
    .sort((a, b) => exact(b[0]) - exact(a[0]) || Number(b[0].endsWith(".com")) - Number(a[0].endsWith(".com")) || b[1] - a[1]);
  return ranked[0]?.[0] ?? null;
}

/** ATS + board slug from a job URL, e.g. boards.greenhouse.io/stripe/jobs/1 -> greenhouse/stripe. */
export function atsFromUrl(url: string | null | undefined): { ats: string; slug: string } | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const seg = u.pathname.split("/").filter(Boolean);
  if (/(^|\.)greenhouse\.io$/.test(host)) {
    const slug = u.searchParams.get("for") ?? (seg[0] === "embed" ? null : seg[0]);
    return slug ? { ats: "greenhouse", slug } : null;
  }
  if (host === "jobs.lever.co" && seg[0]) return { ats: "lever", slug: seg[0] };
  if (host === "jobs.ashbyhq.com" && seg[0]) return { ats: "ashby", slug: seg[0] };
  return null;
}

async function fromAts(ats: string, slug: string, company: string): Promise<string | null> {
  if (ats === "greenhouse") {
    const raw = await fetchText(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}`, true);
    const content = raw ? ((JSON.parse(raw) as { content?: string }).content ?? "") : "";
    const fromContent = content ? companyLinkIn(cheerio.load(content).text(), company) ?? companyLinkIn(content, company) : null;
    if (fromContent) return fromContent;
    const page = await fetchPage(`https://job-boards.greenhouse.io/${encodeURIComponent(slug)}`);
    if (!page) return null;
    const landed = siteDomain(hostOf(page.url));
    if (landed && !isNotCompany(hostOf(page.url))) return landed;
    return companyLinkIn(page.text, company);
  }
  if (ats === "lever") {
    const page = await fetchText(`https://jobs.lever.co/${encodeURIComponent(slug)}`);
    if (!page) return null;
    const $ = cheerio.load(page);
    const logo = hostOf($(".main-header-logo").attr("href") ?? "");
    return logo && !isNotCompany(logo) ? siteDomain(logo) : companyLinkIn(page, company);
  }
  if (ats === "ashby") {
    const page = await fetchText(`https://jobs.ashbyhq.com/${encodeURIComponent(slug)}`);
    const site = page?.match(/"publicWebsite"\s*:\s*"([^"]+)"/)?.[1];
    const h = site ? hostOf(site.startsWith("http") ? site : `https://${site}`) : "";
    return h && !isNotCompany(h) ? siteDomain(h) : null;
  }
  return null;
}

/**
 * The company's own domain, cheapest evidence first:
 *   1. a domain we were given  2. a non-ATS job/apply URL  3. the ATS board's link to the site  4. web search.
 */
export async function resolveCompanyDomain(
  company: string,
  hints: { jobUrl?: string | null; applyUrl?: string | null; companyDomain?: string | null; userId?: number } = {},
): Promise<string | null> {
  if (hints.companyDomain) {
    const h = siteDomain(hostOf(hints.companyDomain.includes("://") ? hints.companyDomain : `https://${hints.companyDomain}`));
    if (h && !isNotCompany(h)) return h;
  }
  for (const url of [hints.applyUrl, hints.jobUrl]) {
    const h = url ? siteDomain(hostOf(url)) : "";
    if (h && !isNotCompany(h)) return h;
  }
  for (const url of [hints.applyUrl, hints.jobUrl]) {
    const ats = atsFromUrl(url);
    if (ats) {
      const d = await fromAts(ats.ats, ats.slug, company).catch(() => null);
      if (d) return d;
    }
  }
  const results = await webSearch(`"${company}" official site`, { userId: hints.userId }).catch(() => []);
  const hosts = results.map((r) => siteDomain(hostOf(r.url))).filter((h) => h && !isNotCompany(h));
  const exact = hosts.filter((h) => exactName(h, company));
  return exact.find((h) => h.endsWith(".com")) ?? exact[0] ?? hosts.find((h) => domainMatchesName(h, company)) ?? null;
}

/**
 * Company row for this name/domain. Matches by domain first, then by name among rows with no domain yet
 * (rows the ATS source created), so we never make a duplicate of an ATS-created company.
 */
export async function upsertCompany(name: string, domain: string | null, extra: { ats?: string | null; atsSlug?: string | null } = {}) {
  const c = schema.companies;
  if (domain) {
    const [byDomain] = await db.select().from(c).where(eq(c.domain, domain));
    if (byDomain) return byDomain;
  }
  const [byName] = await db
    .select()
    .from(c)
    .where(and(sql`lower(${c.name}) = lower(${name})`, domain ? isNull(c.domain) : sql`true`))
    .limit(1);
  if (byName) {
    if (domain && !byName.domain) {
      const [u] = await db.update(c).set({ domain, updatedAt: new Date() }).where(eq(c.id, byName.id)).returning();
      return u;
    }
    return byName;
  }
  const [row] = await db
    .insert(c)
    .values({ name, domain, ats: extra.ats ?? null, atsSlug: extra.atsSlug ?? null })
    .onConflictDoUpdate({ target: c.domain, set: { updatedAt: new Date() } })
    .returning();
  return row;
}
