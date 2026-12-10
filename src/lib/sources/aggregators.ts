import * as cheerio from "cheerio";
import { indeedHost } from "./indeed-parse";
import type { JobSource, RawJob, SourceQuery } from "./types";
import { cached, detectJobType, detectRemote, fetchJson, fetchText, matchesQuery, slugToName, stripHtml } from "./util";

/** Big job boards and aggregators with logged-out search pages or public APIs. No keys. */

const terms = (q: SourceQuery, fallback = "software engineer") => {
  const t = q.keywords.split(",").map((g) => g.trim()).filter(Boolean).slice(0, 3);
  return t.length ? t : [fallback];
};
const late = (q: SourceQuery) => !!q.deadline && Date.now() > q.deadline;
const date = (v: string | number | undefined | null) => {
  const d = v == null || v === "" ? null : new Date(v);
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
const TYPES: [RegExp, string][] = [
  [/intern/i, "internship"],
  [/part/i, "parttime"],
  [/contract|freelance|temporary/i, "contract"],
  [/full|permanent/i, "fulltime"],
];
const typeOf = (title: string, desc: string, raw = "") => {
  const t = detectJobType(title, desc);
  return t !== "unknown" ? t : (TYPES.find(([re]) => re.test(raw))?.[1] ?? "unknown");
};

/** Next.js pages: the server-rendered props. */
export function nextData<T = Record<string, unknown>>(html: string): T | null {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  try {
    return m ? (JSON.parse(m[1]).props?.pageProps as T) : null;
  } catch {
    return null;
  }
}

/** Collect pages of one source: each term × page, dedupe by url, stop at the deadline or a short page. */
async function collect(q: SourceQuery, urls: (term: string) => string[], parse: (body: string) => RawJob[], key: string, full = 1): Promise<RawJob[]> {
  const jobs: RawJob[] = [];
  for (const term of terms(q)) {
    for (const url of urls(term)) {
      if (late(q)) return jobs;
      const got = parse(await cached(`${key}:${url}`, () => fetchText(url)));
      jobs.push(...got.filter((g) => !jobs.some((j) => j.url === g.url)));
      if (got.length < full) break;
    }
  }
  return jobs;
}

// ── Talent.com (many countries: pk.talent.com, ae., uk., www. = US …) ────────

export function parseTalent(html: string, host: string): RawJob[] {
  const $ = cheerio.load(html);
  return $("[data-new-id]")
    .toArray()
    .flatMap((el) => {
      const id = $(el).attr("data-new-id");
      const title = $(el).find('[class*="JobCard_title"]').first().text().trim();
      const company = $(el).find('[class*="JobCard_company"]').first().text().trim();
      if (!id || !title || !company) return [];
      const location = $(el).find('[class*="JobCard_location"]').first().text().trim();
      const description = $(el).find("p").first().text().replace(/Show more$/, "").trim();
      const url = `https://${host}/view?id=${id}`;
      return [
        {
          source: "talent",
          externalId: id,
          url,
          applyUrl: url,
          title,
          company,
          location,
          remote: detectRemote(location, `${title} ${description}`),
          jobType: typeOf(title, description),
          description,
          ats: "other",
          postedAt: date($(el).find("time").attr("datetime")),
        },
      ];
    });
}

export const talentSource: JobSource = {
  id: "talent",
  name: "Talent.com",
  region: "global",
  kind: "logged-out search, picks the country site from your location (pk., ae., uk. …)",
  // Pakistan's past-day jobs; later pages render only in the browser.
  async latest(n) {
    return n === 1 ? parseTalent(await fetchText("https://pk.talent.com/jobs?l=Pakistan&date=1"), "pk.talent.com") : [];
  },
  async search(q) {
    const host = indeedHost(q.location).replace("indeed.com", "talent.com");
    // Talent ignores l=Remote; "remote" in the keywords works.
    const jobs = await collect(
      q,
      (k) => [1, 2].map((p) => `https://${host}/jobs?${new URLSearchParams({ k: q.remoteOnly ? `${k} remote` : k, l: q.location, ...(p > 1 ? { p: String(p) } : {}) })}`),
      (h) => parseTalent(h, host),
      "talent",
      10,
    );
    return jobs.filter((j) => matchesQuery(j, { ...q, keywords: "", location: "" })).slice(0, q.limit);
  },
};

// ── SimplyHired (US) ─────────────────────────────────────────────────────────

interface ShJob {
  jobKey: string;
  title: string;
  company?: string;
  location?: string;
  snippet?: string;
  jobTypes?: string[];
  remoteAttributes?: string[];
  salaryInfo?: string;
  dateOnIndeed?: number;
}

export function parseSimplyHired(html: string): RawJob[] {
  return (nextData<{ jobs?: ShJob[] }>(html)?.jobs ?? [])
    .filter((j) => j.jobKey && j.title && j.company)
    .map((j) => {
      const url = `https://www.simplyhired.com/job/${j.jobKey}`;
      const location = j.location ?? "";
      return {
        source: "simplyhired",
        externalId: j.jobKey,
        url,
        applyUrl: url,
        title: j.title,
        company: j.company!,
        location,
        remote: !!j.remoteAttributes?.some((a) => /remote/i.test(a)) || detectRemote(location),
        jobType: typeOf(j.title, j.snippet ?? "", j.jobTypes?.join(" ")),
        description: j.snippet ?? "",
        salary: j.salaryInfo || null,
        ats: "other",
        postedAt: date(j.dateOnIndeed),
      };
    });
}

export const simplyhiredSource: JobSource = {
  id: "simplyhired",
  name: "SimplyHired",
  region: "global",
  kind: "logged-out search page (US)",
  browserOnly: true, // 403s datacenter IPs, WARP included
  async search(q) {
    const l = q.location || (q.remoteOnly ? "remote" : "");
    // Results are relevance-sorted and often months old; t= keeps only recent posts (1/3/7/14/30 days).
    const t = String([1, 3, 7, 14, 30].find((d) => d >= q.maxAgeDays) ?? 30);
    const jobs = await collect(q, (k) => [`https://www.simplyhired.com/search?${new URLSearchParams({ q: k, l, t })}`], parseSimplyHired, "simplyhired");
    return jobs.filter((j) => matchesQuery(j, { ...q, keywords: "", location: "" })).slice(0, q.limit);
  },
};

// ── Reed (UK) ────────────────────────────────────────────────────────────────

interface ReedJob {
  url: string;
  jobDetail: {
    jobId: number;
    jobTitle: string;
    ouName?: string;
    jobDescriptionSnippet?: string;
    displayDate?: string;
    displayLocationName?: string;
    salaryFrom?: number;
    salaryTo?: number;
    isFullTime?: boolean;
    isPartTime?: boolean;
    workingOption?: string;
  };
}

export function parseReed(html: string): RawJob[] {
  return (nextData<{ searchResults?: { jobs?: ReedJob[] } }>(html)?.searchResults?.jobs ?? [])
    .filter((j) => j.url && j.jobDetail?.jobTitle && j.jobDetail.ouName)
    .map(({ url: path, jobDetail: d }) => {
      const url = new URL(path, "https://www.reed.co.uk").href;
      const remote = /remote/i.test(d.workingOption ?? "");
      const description = d.jobDescriptionSnippet ?? "";
      return {
        source: "reed",
        externalId: String(d.jobId),
        url,
        applyUrl: url,
        title: d.jobTitle,
        company: d.ouName!,
        location: [d.displayLocationName, "UK"].filter(Boolean).join(", ") + (remote ? " (remote)" : ""),
        remote,
        jobType: typeOf(d.jobTitle, description, d.isPartTime ? "part" : d.isFullTime ? "full" : ""),
        description,
        salary: d.salaryTo ? `GBP ${d.salaryFrom ?? ""}-${d.salaryTo}` : null,
        ats: "other",
        postedAt: date(d.displayDate),
      };
    });
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const reedSource: JobSource = {
  id: "reed",
  name: "Reed",
  region: "global",
  kind: "logged-out search page (UK)",
  async search(q) {
    const where = q.location && !/remote/i.test(q.location) ? `-in-${slug(q.location)}` : "";
    const jobs = await collect(q, (k) => [1, 2].map((p) => `https://www.reed.co.uk/jobs/${slug(k)}-jobs${where}${p > 1 ? `?pageno=${p}` : ""}`), parseReed, "reed", 20);
    return jobs.filter((j) => matchesQuery(j, { ...q, keywords: "", location: "" })).slice(0, q.limit);
  },
};

// ── Arc.dev (remote dev jobs) ────────────────────────────────────────────────

interface ArcJob {
  randomKey: string;
  title: string;
  jobType?: string;
  urlString: string;
  postedAt?: number;
  requiredCountries?: string[];
  company?: { name?: string };
  categories?: { name: string }[];
}

export function parseArc(html: string): RawJob[] {
  const p = nextData<{ externalJobs?: ArcJob[]; arcJobs?: ArcJob[] }>(html);
  // arcJobs hide the company until you sign in; only listings with a company name are usable.
  return [...(p?.arcJobs ?? []), ...(p?.externalJobs ?? [])]
    .filter((j) => j.randomKey && j.title && j.company?.name)
    .map((j) => {
      const url = `https://arc.dev/remote-jobs/j/${j.urlString}-${j.randomKey}`;
      const tags = (j.categories ?? []).map((c) => c.name).join(", ");
      return {
        source: "arc",
        externalId: j.randomKey,
        url,
        applyUrl: url,
        title: j.title,
        company: j.company!.name!,
        location: j.requiredCountries?.length ? `Remote (${j.requiredCountries.join(", ")})` : "Remote",
        remote: true,
        jobType: typeOf(j.title, "", j.jobType),
        description: tags ? `Skills: ${tags}` : "",
        ats: "other",
        postedAt: j.postedAt ? new Date(j.postedAt * 1000) : null,
      };
    });
}

export const arcSource: JobSource = {
  id: "arc",
  name: "Arc.dev",
  region: "remote",
  kind: "logged-out listing page, remote dev jobs",
  async search(q) {
    const jobs: RawJob[] = [];
    for (const url of ["https://arc.dev/remote-jobs", ...terms(q).map((t) => `https://arc.dev/remote-jobs/${slug(t)}`)]) {
      if (late(q)) break;
      const html = await cached(`arc:${url}`, () => fetchText(url)).catch(() => ""); // skill pages 404 for unknown terms
      jobs.push(...parseArc(html).filter((g) => !jobs.some((j) => j.url === g.url)));
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
};

// ── Y Combinator: Work at a Startup ──────────────────────────────────────────

interface YcJob {
  id: number;
  title: string;
  url: string;
  location?: string;
  type?: string;
  roleSpecificType?: string;
  salaryRange?: string;
  minExperience?: string;
  visa?: string;
  companyName?: string;
  companyBatchName?: string;
  companyOneLiner?: string;
}

export function parseYc(html: string): RawJob[] {
  // Inertia.js: page props as an HTML-escaped JSON attribute.
  const page = cheerio.load(html)("[data-page]").attr("data-page");
  let posts: YcJob[] = [];
  try {
    posts = page ? (JSON.parse(page).props?.jobPostings ?? []) : [];
  } catch {
    return [];
  }
  return posts
    .filter((j) => j.id && j.title && j.companyName && j.url)
    .map((j) => {
      const url = new URL(j.url, "https://www.ycombinator.com").href;
      const location = j.location ?? "";
      const description = [j.companyOneLiner, j.roleSpecificType && `Role: ${j.roleSpecificType}`, j.minExperience && `Experience: ${j.minExperience}`, j.visa && `Visa: ${j.visa}`, j.companyBatchName && `YC ${j.companyBatchName}`]
        .filter(Boolean)
        .join("\n");
      return {
        source: "yc",
        externalId: String(j.id),
        url,
        applyUrl: url,
        title: j.title.trim(),
        company: j.companyName!,
        location,
        remote: detectRemote(location),
        jobType: typeOf(j.title, "", j.type),
        description,
        salary: j.salaryRange || null,
        ats: "other",
        postedAt: null, // the page only says "about 1 month"
      };
    });
}

export const ycSource: JobSource = {
  id: "yc",
  name: "Y Combinator jobs",
  region: "tech",
  kind: "logged-out listing page, YC startups",
  async search(q) {
    const pages = ["", "/role/software-engineer", "/l/remote", "/role/software-engineer/remote", "/role/design", "/role/product"];
    const jobs: RawJob[] = [];
    for (const p of pages) {
      if (late(q)) break;
      const url = `https://www.ycombinator.com/jobs${p}`;
      const html = await cached(`yc:${url}`, () => fetchText(url)).catch(() => "");
      jobs.push(...parseYc(html).filter((g) => !jobs.some((j) => j.url === g.url)));
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
};

// ── Landing.jobs (Europe tech, public API) ───────────────────────────────────

interface LandingJob {
  id: number;
  title: string;
  url: string;
  type?: string;
  remote?: boolean;
  published_at?: string;
  currency_code?: string;
  gross_salary_low?: number;
  gross_salary_high?: number;
  tags?: string[];
  role_description?: string;
  main_requirements?: string;
  locations?: { city?: string; country_code?: string }[];
}

export function mapLanding(list: LandingJob[]): RawJob[] {
  return list
    .filter((j) => j.id && j.title && j.url)
    .map((j) => {
      const company = slugToName(/\/at\/([^/]+)\//.exec(j.url)?.[1] ?? "");
      const location = (j.locations ?? []).map((l) => [l.city, l.country_code].filter(Boolean).join(", ")).join(" / ");
      const description = [stripHtml(j.role_description), stripHtml(j.main_requirements), j.tags?.length && `Tags: ${j.tags.join(", ")}`].filter(Boolean).join("\n\n");
      return {
        source: "landingjobs",
        externalId: String(j.id),
        url: j.url,
        applyUrl: j.url,
        title: j.title,
        company,
        location: j.remote ? `Remote${location ? ` (${location})` : ""}` : location,
        remote: !!j.remote,
        jobType: typeOf(j.title, description, j.type),
        description,
        salary: j.gross_salary_high ? `${j.currency_code ?? "EUR"} ${j.gross_salary_low ?? ""}-${j.gross_salary_high}/year` : null,
        ats: "other",
        postedAt: date(j.published_at),
      };
    })
    .filter((j) => j.company);
}

export const landingjobsSource: JobSource = {
  id: "landingjobs",
  name: "Landing.jobs",
  region: "global",
  kind: "free public API, Europe tech",
  async search(q) {
    const jobs: RawJob[] = [];
    for (let offset = 0; offset < 150 && !late(q); offset += 50) {
      const url = `https://landing.jobs/api/v1/jobs?limit=50&offset=${offset}`;
      const got = mapLanding(await cached(`landingjobs:${url}`, () => fetchJson<LandingJob[]>(url)));
      jobs.push(...got);
      if (got.length < 40) break;
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
};
