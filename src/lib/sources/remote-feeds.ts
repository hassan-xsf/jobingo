import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, fetchJson, fetchText, matchesQuery, stripHtml } from "./util";

/**
 * Free remote-job feeds (worldwide; most accept Pakistan-based applicants): Himalayas, Jobicy, We Work Remotely,
 * Working Nomads. All public, no key. Their terms ask to link back to the job page, which we keep as `url`.
 */

const TYPE = (s: string | undefined) => {
  const t = (s ?? "").toLowerCase();
  if (/intern/.test(t)) return "internship";
  if (/part/.test(t)) return "parttime";
  if (/contract|freelance|temporary/.test(t)) return "contract";
  if (/full/.test(t)) return "fulltime";
  return "unknown";
};
const typeOf = (title: string, desc: string, raw?: string) => {
  const t = detectJobType(title, desc);
  return t !== "unknown" ? t : TYPE(raw);
};
const terms = (keywords: string) => keywords.split(",").map((g) => g.trim()).filter(Boolean).slice(0, 3);

// ── Himalayas ────────────────────────────────────────────────────────────────

interface HimalayasJob {
  title: string;
  companyName: string;
  employmentType?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  currency?: string;
  salaryPeriod?: string;
  locationRestrictions?: string[];
  description?: string;
  pubDate?: number;
  applicationLink?: string;
  guid: string;
}

export function mapHimalayas(jobs: HimalayasJob[]): RawJob[] {
  return jobs.map((j) => {
    const description = stripHtml(j.description);
    return {
      source: "himalayas",
      externalId: j.guid,
      url: j.guid,
      applyUrl: j.applicationLink || j.guid,
      title: j.title,
      company: j.companyName,
      location: j.locationRestrictions?.length ? `Remote (${j.locationRestrictions.join(", ")})` : "Remote",
      remote: true,
      jobType: typeOf(j.title, description, j.employmentType),
      description,
      salary: j.maxSalary ? `${j.currency ?? "USD"} ${j.minSalary ?? ""}-${j.maxSalary}${j.salaryPeriod ? `/${j.salaryPeriod}` : ""}` : null,
      ats: "other",
      postedAt: j.pubDate ? new Date(j.pubDate * 1000) : null,
    };
  });
}

export const himalayasSource: JobSource = {
  id: "himalayas",
  region: "remote",
  name: "Himalayas",
  kind: "free public API, remote only",
  // Newest first, 20 a page.
  async latest(n) {
    const data = await fetchJson<{ jobs: HimalayasJob[] }>(`https://himalayas.app/jobs/api?limit=20&offset=${(n - 1) * 20}`);
    return mapHimalayas(data.jobs ?? []);
  },
  async search(q) {
    const jobs: RawJob[] = [];
    for (const term of terms(q.keywords).length ? terms(q.keywords) : ["software"]) {
      for (let page = 1; page <= 3; page++) {
        const url = `https://himalayas.app/jobs/api/search?${new URLSearchParams({ q: term, page: String(page) })}`;
        const data = await cached(`himalayas:${url}`, () => fetchJson<{ jobs: HimalayasJob[] }>(url));
        const got = mapHimalayas(data.jobs ?? []);
        jobs.push(...got.filter((g) => !jobs.some((j) => j.url === g.url)));
        if (got.length < 20 || (q.deadline && Date.now() > q.deadline)) break;
      }
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
};

// ── Jobicy ───────────────────────────────────────────────────────────────────

interface JobicyJob {
  id: number;
  url: string;
  jobTitle: string;
  companyName: string;
  jobType?: string[];
  jobGeo?: string;
  jobDescription?: string;
  pubDate?: string;
  annualSalaryMin?: number;
  annualSalaryMax?: number;
  salaryCurrency?: string;
}

export function mapJobicy(jobs: JobicyJob[]): RawJob[] {
  return jobs.map((j) => {
    const description = stripHtml(j.jobDescription);
    return {
      source: "jobicy",
      externalId: String(j.id),
      url: j.url,
      applyUrl: j.url,
      title: stripHtml(j.jobTitle),
      company: stripHtml(j.companyName),
      location: j.jobGeo && !/anywhere/i.test(j.jobGeo) ? `Remote (${j.jobGeo})` : "Remote",
      remote: true,
      jobType: typeOf(j.jobTitle, description, j.jobType?.join(" ")),
      description,
      salary: j.annualSalaryMax ? `${j.salaryCurrency ?? "USD"} ${j.annualSalaryMin ?? ""}-${j.annualSalaryMax}/year` : null,
      ats: "other",
      postedAt: j.pubDate ? new Date(j.pubDate) : null,
    };
  });
}

export const jobicySource: JobSource = {
  id: "jobicy",
  region: "remote",
  name: "Jobicy",
  kind: "free public API, remote only",
  async latest(n) {
    return n === 1 ? mapJobicy((await cached("jobicy:latest", () => fetchJson<{ jobs: JobicyJob[] }>("https://jobicy.com/api/v2/remote-jobs?count=100"))).jobs ?? []) : [];
  },
  async search(q) {
    // Tag search is loose, so our own keyword match runs after. Jobicy allows 1 request per second per IP.
    const jobs: RawJob[] = [];
    for (const [i, term] of (terms(q.keywords).length ? terms(q.keywords) : [""]).entries()) {
      if (i) await new Promise((r) => setTimeout(r, 1100));
      const url = `https://jobicy.com/api/v2/remote-jobs?${new URLSearchParams({ count: "100", ...(term ? { tag: term } : {}) })}`;
      const data = await cached(`jobicy:${url}`, () => fetchJson<{ jobs: JobicyJob[] }>(url));
      jobs.push(...mapJobicy(data.jobs ?? []).filter((g) => !jobs.some((j) => j.url === g.url)));
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
};

// ── We Work Remotely (RSS) ───────────────────────────────────────────────────

const tag = (item: string, name: string) => {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(item)?.[1] ?? "";
  return m.replace(/^<!\[CDATA\[|\]\]>$/g, "").trim();
};
const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

export function parseWwrRss(xml: string): RawJob[] {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const full = unescape(tag(item, "title"));
    const at = full.indexOf(": ");
    // Each category feed tags the same job with its own utm_campaign: drop the query so one job is one url.
    const link = unescape(tag(item, "link") || tag(item, "guid")).split("?")[0];
    if (at < 1 || !/^https?:\/\//.test(link)) return [];
    const title = full.slice(at + 2).trim();
    const description = stripHtml(unescape(tag(item, "description")));
    const region = unescape(tag(item, "region"));
    const date = new Date(tag(item, "pubDate"));
    return [
      {
        source: "weworkremotely",
        externalId: link,
        url: link,
        applyUrl: link,
        title,
        company: full.slice(0, at).trim(),
        location: region ? `Remote (${region})` : "Remote",
        remote: true,
        jobType: typeOf(title, description, tag(item, "type")),
        description,
        ats: "other",
        postedAt: Number.isNaN(date.getTime()) ? null : date,
      },
    ];
  });
}

const WWR_FEEDS = ["remote-programming-jobs", "remote-full-stack-programming-jobs", "remote-back-end-programming-jobs", "remote-front-end-programming-jobs", "remote-devops-sysadmin-jobs", "remote-design-jobs"];

async function wwrAll(deadline?: number): Promise<RawJob[]> {
  const jobs: RawJob[] = [];
  for (const feed of ["remote-jobs", ...WWR_FEEDS.map((f) => `categories/${f}`)]) {
    const xml = await cached(`wwr:${feed}`, () => fetchText(`https://weworkremotely.com/${feed}.rss`)).catch(() => "");
    jobs.push(...parseWwrRss(xml).filter((g) => !jobs.some((j) => j.url === g.url)));
    if (deadline && Date.now() > deadline) break;
  }
  return jobs;
}

export const weworkremotelySource: JobSource = {
  id: "weworkremotely",
  region: "remote",
  name: "We Work Remotely",
  kind: "public RSS, remote only",
  async latest(n) {
    return n === 1 ? wwrAll() : [];
  },
  async search(q) {
    return (await wwrAll(q.deadline)).filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
};

// ── Working Nomads ───────────────────────────────────────────────────────────

interface NomadJob {
  url: string;
  title: string;
  description?: string;
  company_name: string;
  category_name?: string;
  tags?: string;
  location?: string;
  pub_date?: string;
}

export function mapWorkingNomads(jobs: NomadJob[]): RawJob[] {
  return jobs.map((j) => {
    const description = stripHtml(j.description);
    return {
      source: "workingnomads",
      externalId: j.url,
      url: j.url,
      applyUrl: j.url,
      title: j.title,
      company: j.company_name,
      location: j.location ? `Remote (${j.location})` : "Remote",
      remote: true,
      jobType: typeOf(j.title, description),
      description: j.tags ? `${description}\n\nTags: ${j.tags}` : description,
      ats: "other",
      postedAt: j.pub_date ? new Date(j.pub_date) : null,
    };
  });
}

const nomads = async () => mapWorkingNomads(await cached("workingnomads", () => fetchJson<NomadJob[]>("https://www.workingnomads.com/api/exposed_jobs/")));

export const workingnomadsSource: JobSource = {
  id: "workingnomads",
  region: "remote",
  name: "Working Nomads",
  kind: "free public API, remote only",
  async latest(n) {
    return n === 1 ? nomads() : [];
  },
  async search(q) {
    return (await nomads()).filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
};
