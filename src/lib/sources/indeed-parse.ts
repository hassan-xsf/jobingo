import * as cheerio from "cheerio";
import type { RawJob, SourceQuery } from "./types";
import { detectJobType, detectRemote, stripHtml } from "./util";

// Pure Indeed parsing (no Node or DB imports): shared by the server source and the browser extension.

export const CHALLENGE = /just a moment|security check|additional verification|captcha|are you a human/i;
const JT: Record<string, string> = { internship: "internship", fulltime: "fulltime", parttime: "parttime", contract: "contract" };
const TAXO: Record<string, string> = { internship: "internship", "full-time": "fulltime", "part-time": "parttime", contract: "contract", temporary: "contract" };
export const PAGES = 2;

// Country sites list local jobs www.indeed.com doesn't (pk.indeed.com: Lahore, Karachi…). Plain fetch works on most of them.
const HOSTS: [RegExp, string][] = [
  [/pakistan|lahore|karachi|islamabad|rawalpindi|faisalabad|peshawar|multan|quetta|sialkot/i, "pk.indeed.com"],
  [/\buae\b|emirates|dubai|abu dhabi|sharjah/i, "ae.indeed.com"],
  [/saudi|riyadh|jeddah/i, "sa.indeed.com"],
  [/\bindia\b|bangalore|bengaluru|mumbai|delhi|hyderabad, india|pune|chennai/i, "in.indeed.com"],
  [/\b(uk|united kingdom|england|london|manchester)\b/i, "uk.indeed.com"],
  [/canada|toronto|vancouver|montreal/i, "ca.indeed.com"],
  [/australia|sydney|melbourne/i, "au.indeed.com"],
  [/germany|deutschland|berlin|munich/i, "de.indeed.com"],
];

export function indeedHost(location: string): string {
  return HOSTS.find(([re]) => re.test(location))?.[1] ?? "www.indeed.com";
}

export function indeedSearchUrl(q: SourceQuery, start = 0): string {
  const p = new URLSearchParams({ q: q.keywords.replace(/,/g, " or "), l: q.remoteOnly && !q.location ? "Remote" : q.location });
  if (q.maxAgeDays > 0) p.set("fromage", String(Math.min(q.maxAgeDays, 14)));
  const filters = `${q.remoteOnly ? "attr(DSQF7)" : ""}${JT[q.jobType] ? `jt(${JT[q.jobType]})` : ""}`;
  if (filters) p.set("sc", `0kf:${filters};`);
  if (start) p.set("start", String(start));
  return `https://${indeedHost(q.location)}/jobs?${p}`;
}

interface MosaicCard {
  jobkey: string;
  displayTitle?: string;
  title?: string;
  company?: string;
  formattedLocation?: string;
  remoteLocation?: boolean;
  /** Fully remote jobs often keep a city in formattedLocation; this is the real flag. */
  remoteWorkModel?: { type?: string };
  pubDate?: number;
  snippet?: string;
  salarySnippet?: { text?: string };
  taxonomyAttributes?: { label: string; attributes: { label: string }[] }[];
}

/** Job cards from an Indeed search results page (window.mosaic job-card JSON). */
export function parseIndeedSearchHtml(html: string, host = "www.indeed.com"): RawJob[] {
  const m = /window\.mosaic\.providerData\["mosaic-provider-jobcards"\]\s*=\s*(\{.*?\});\s*\n/s.exec(html);
  if (!m) return [];
  let results: MosaicCard[] = [];
  try {
    results = JSON.parse(m[1])?.metaData?.mosaicProviderJobCardsModel?.results ?? [];
  } catch {
    return [];
  }
  return results
    .filter((r) => r.jobkey && (r.displayTitle || r.title) && r.company)
    .map((r) => {
      const title = (r.displayTitle || r.title)!;
      const location = r.formattedLocation ?? "";
      const description = stripHtml(r.snippet);
      const types = (r.taxonomyAttributes?.find((t) => t.label === "job-types")?.attributes ?? []).map((a) => TAXO[a.label.toLowerCase()]).filter(Boolean);
      const fromTitle = detectJobType(title, description);
      return {
        source: "indeed",
        externalId: r.jobkey,
        url: `https://${host}/viewjob?jk=${r.jobkey}`,
        title,
        company: r.company!,
        location,
        remote: !!r.remoteLocation || r.remoteWorkModel?.type === "REMOTE_ALWAYS" || detectRemote(location, description),
        // Employers tick several types; the title is the better signal, then the first ticked type.
        jobType: fromTitle !== "unknown" ? fromTitle : (types[0] ?? "unknown"),
        description,
        salary: r.salarySnippet?.text || null,
        ats: "indeed",
        postedAt: r.pubDate ? new Date(r.pubDate) : null,
      };
    });
}

export interface IndeedJobDetail {
  title: string;
  company: string;
  location: string;
  description: string;
  salary: string | null;
  jobType: string;
  /** "Apply on company site" target, when Indeed exposes it. */
  applyUrl: string | null;
}

/** A viewjob page (the extension sends the page the user is looking at). */
export function parseIndeedJobHtml(html: string): IndeedJobDetail {
  const $ = cheerio.load(html);
  const text = (sel: string) => $(sel).first().text().replace(/\s+/g, " ").trim();
  let ld: { title?: string; hiringOrganization?: { name?: string }; employmentType?: string | string[]; jobLocation?: { address?: { addressLocality?: string; addressRegion?: string } } } = {};
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const j = JSON.parse($(el).html() ?? "");
      if (j?.["@type"] === "JobPosting") ld = j;
    } catch {
      // not JSON-LD we can use
    }
  });
  const title = $("h1.jobsearch-JobInfoHeader-title span").first().text().trim() || text("h1") || ld.title || "";
  const description = stripHtml($("#jobDescriptionText").html() ?? "");
  const addr = ld.jobLocation?.address;
  const meta = text("#salaryInfoAndJobType");
  const salary = /\$[\d,.]+[^-]*?(?:hour|year|month|week|day)|\$[\d,.kK]+\s*-\s*\$[\d,.kK]+[^-]*?(?:hour|year|month|week|day)/i.exec(meta)?.[0]?.trim() ?? null;
  const ldType = String([ld.employmentType].flat()[0] ?? "").toLowerCase();
  const fromTitle = detectJobType(title, `${meta} ${description}`);
  return {
    title,
    company: text("[data-testid='inlineHeader-companyName']") || text("[data-company-name]") || ld.hiringOrganization?.name || "",
    location: text("[data-testid='inlineHeader-companyLocation']") || text("[data-testid='job-location']") || [addr?.addressLocality, addr?.addressRegion].filter(Boolean).join(", "),
    description,
    salary,
    jobType: fromTitle !== "unknown" ? fromTitle : ldType === "intern" ? "internship" : ldType === "full_time" ? "fulltime" : ldType === "part_time" ? "parttime" : ldType === "contractor" ? "contract" : "unknown",
    applyUrl: externalApply($("#applyButtonLinkContainer a, a[href*='applystart']").first().attr("href")),
  };
}

function externalApply(href: string | undefined): string | null {
  if (!href) return null;
  try {
    const u = new URL(href, "https://www.indeed.com");
    const inner = u.searchParams.get("url");
    return inner && !/indeed\./.test(new URL(inner).hostname) ? inner : null;
  } catch {
    return null;
  }
}

/** (b) Fallback: cards from search-engine results for indeed.com/viewjob pages. */
export function parseIndeedSearchResults(results: { url: string; title: string; snippet: string }[]): RawJob[] {
  const out: RawJob[] = [];
  for (const r of results) {
    let jk: string | null = null;
    try {
      const u = new URL(r.url);
      if (!/(^|\.)indeed\.com$/.test(u.hostname)) continue;
      jk = u.searchParams.get("jk") ?? /-([0-9a-f]{16})(?:\?|$)/.exec(u.pathname)?.[1] ?? null;
    } catch {
      continue;
    }
    if (!jk) continue;
    // "Backend Intern - Acme Corp - Austin, TX - Indeed.com"
    const parts = r.title.replace(/\s*[-|–]\s*Indeed(\.com)?\s*$/i, "").split(/\s+[-–|]\s+/);
    if (parts.length < 2) continue;
    const [title, company, ...rest] = parts;
    const location = rest.join(", ");
    out.push({
      source: "indeed",
      externalId: jk,
      url: `https://www.indeed.com/viewjob?jk=${jk}`,
      title: title.trim(),
      company: company.trim(),
      location,
      remote: detectRemote(location, r.snippet),
      jobType: detectJobType(title, r.snippet),
      description: r.snippet,
      ats: "indeed",
    });
  }
  return out;
}
