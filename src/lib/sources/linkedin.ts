import * as cheerio from "cheerio";
import type { JobSource, RawJob, SourceQuery } from "./types";
import { detectJobType, detectRemote, domainOf, fetchText, guessAts, HttpError, matchesQuery, stripHtml } from "./util";

/**
 * LinkedIn logged-out "guest" jobs API (the HTML fragments linkedin.com/jobs uses for signed-out visitors).
 * Never logs in. ≤1 request/second, stops on 429.
 */

const BASE = "https://www.linkedin.com/jobs-guest/jobs/api";
const JT: Record<string, string> = { internship: "I", fulltime: "F", parttime: "P", contract: "C" };
const PAGE = 10;
const MAX_PAGES = 4;
const DESCRIBE = 15;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

export function linkedinSearchUrl(q: SourceQuery, start: number): string {
  const p = new URLSearchParams({ keywords: q.keywords.replace(/,/g, " OR "), location: q.location || (q.remoteOnly ? "Worldwide" : ""), start: String(start) });
  if (q.maxAgeDays > 0) p.set("f_TPR", `r${q.maxAgeDays * 86_400}`);
  if (JT[q.jobType]) p.set("f_JT", JT[q.jobType]);
  if (q.remoteOnly) p.set("f_WT", "2");
  return `${BASE}/seeMoreJobPostings/search?${p}`;
}

/** Job cards from a guest search page (or the public /jobs/search page). */
export function parseLinkedInSearchHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const out: RawJob[] = [];
  $("[data-entity-urn*='jobPosting:']").each((_, el) => {
    const card = $(el);
    const id = /jobPosting:(\d+)/.exec(card.attr("data-entity-urn") ?? "")?.[1];
    const title = clean(card.find(".base-search-card__title").text());
    const company = clean(card.find(".base-search-card__subtitle").text());
    if (!id || !title || !company) return;
    const location = clean(card.find(".job-search-card__location").text());
    const date = card.find("time").attr("datetime");
    out.push({
      source: "linkedin",
      externalId: id,
      url: `https://www.linkedin.com/jobs/view/${id}`,
      title,
      company,
      location,
      remote: detectRemote(location),
      jobType: detectJobType(title),
      ats: "linkedin",
      postedAt: date ? new Date(date) : null,
    });
  });
  return out;
}

export interface LinkedInJobDetail {
  title: string;
  company: string;
  location: string;
  description: string;
  jobType: string;
  /** External "apply on company site" URL when the page exposes it (logged-in pages, some guest pages). */
  applyUrl: string | null;
}

const EMPLOYMENT: Record<string, string> = { internship: "internship", "full-time": "fulltime", "part-time": "parttime", contract: "contract", temporary: "contract" };

/** A guest jobPosting fragment, or a full /jobs/view page (the extension sends the page the user is on). */
export function parseLinkedInJobHtml(html: string): LinkedInJobDetail {
  const $ = cheerio.load(html);
  const pick = (...sel: string[]) => sel.map((s) => clean($(s).first().text())).find(Boolean) ?? "";
  const title = pick(".top-card-layout__title", ".topcard__title", ".job-details-jobs-unified-top-card__job-title", "h1");
  const description = stripHtml($(".show-more-less-html__markup").first().html() ?? $(".jobs-description__content").first().html() ?? $("#job-details").first().html() ?? "");
  let employment = "";
  $(".description__job-criteria-item").each((_, el) => {
    if (/employment type/i.test($(el).find(".description__job-criteria-subheader").text())) employment = clean($(el).find(".description__job-criteria-text").text()).toLowerCase();
  });
  const fromTitle = detectJobType(title, description);
  return {
    title,
    company: pick(".topcard__org-name-link", ".topcard__flavor a", ".job-details-jobs-unified-top-card__company-name"),
    location: pick(".topcard__flavor--bullet", ".job-details-jobs-unified-top-card__primary-description-container .tvm__text"),
    description,
    jobType: fromTitle !== "unknown" ? fromTitle : (EMPLOYMENT[employment] ?? "unknown"),
    applyUrl: externalApplyUrl($),
  };
}

function externalApplyUrl($: cheerio.CheerioAPI): string | null {
  // Older guest pages embed it as <code id="applyUrl"><!--"https://www.linkedin.com/jobs/view/externalApply/...?url=<encoded>"--></code>.
  const raw = /"(https?:[^"]+)"/.exec($("code#applyUrl").html() ?? "")?.[1] ?? $("a[href*='externalApply'], a[data-tracking-control-name*='offsite']").attr("href") ?? null;
  if (!raw) return null;
  try {
    const inner = new URL(raw, "https://www.linkedin.com").searchParams.get("url");
    const url = inner ?? raw;
    return domainOf(url)?.endsWith("linkedin.com") ? null : url;
  } catch {
    return null;
  }
}

/** null = still rate limited after backing off (caller stops). LinkedIn's 429s are sporadic; one wait usually clears them. */
async function get(url: string): Promise<string | null> {
  for (const wait of [4000, 10_000, -1]) {
    try {
      return await fetchText(url, { headers: { Accept: "text/html", "Accept-Language": "en-US,en;q=0.9" } });
    } catch (err) {
      if (!(err instanceof HttpError && (err.status === 429 || err.status === 999))) throw err;
      if (wait < 0) return null;
      await sleep(wait);
    }
  }
  return null;
}

const LATEST: SourceQuery[] = [
  { keywords: "", location: "Pakistan", remoteOnly: false, jobType: "any", maxAgeDays: 1, limit: PAGE, userId: 0 },
  { keywords: "", location: "Worldwide", remoteOnly: true, jobType: "any", maxAgeDays: 1, limit: PAGE, userId: 0 },
];

export const linkedinSource: JobSource = {
  id: "linkedin",
  region: "global",
  name: "LinkedIn",
  kind: "logged-out guest jobs pages",
  // Newest past-day jobs in Pakistan + remote worldwide, cards only (descriptions are fetched when a job is opened).
  async latest(n) {
    const jobs: RawJob[] = [];
    for (const [i, q] of LATEST.entries()) {
      if (i) await sleep(1100);
      const html = await get(`${linkedinSearchUrl(q, (n - 1) * PAGE)}&sortBy=DD`);
      if (html) jobs.push(...parseLinkedInSearchHtml(html));
    }
    return jobs;
  },
  async search(q) {
    const jobs: RawJob[] = [];
    const seen = new Set<string>();
    for (let page = 0; page < MAX_PAGES && jobs.length < q.limit; page++) {
      if (page) await sleep(1100);
      const html = await get(linkedinSearchUrl(q, page * PAGE));
      if (html === null) break;
      const cards = parseLinkedInSearchHtml(html).filter((j) => !seen.has(j.externalId!));
      if (!cards.length) break;
      for (const c of cards) {
        seen.add(c.externalId!);
        // f_JT already filtered by type; trust it when the title alone doesn't say.
        if (JT[q.jobType] && c.jobType === "unknown") c.jobType = q.jobType;
      }
      jobs.push(...cards);
    }
    const top = jobs.slice(0, q.limit);
    for (const job of top.slice(0, DESCRIBE)) {
      await sleep(2000);
      const html = await get(`${BASE}/jobPosting/${job.externalId}`).catch(() => null);
      if (html === null) break;
      const d = parseLinkedInJobHtml(html);
      job.description = d.description;
      // Interns are often tagged "Full-time" on LinkedIn, so the title wins.
      if (job.jobType === "unknown") job.jobType = d.jobType;
      job.remote = job.remote || detectRemote(job.location, d.description);
      if (d.applyUrl) {
        job.applyUrl = d.applyUrl;
        job.ats = guessAts(d.applyUrl) ?? "other";
      }
    }
    // LinkedIn already matched keywords + location; re-check only type/remote/age (local word matching is stricter
    // than LinkedIn's and would drop "Software Engineering Intern" for "software engineer intern").
    return top.filter((j) => matchesQuery(j, { ...q, keywords: "", location: "" }));
  },
};
