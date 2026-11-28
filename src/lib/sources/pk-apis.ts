import { enc, outside, terms, where } from "./tab-boards";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, fetchJson, matchesQuery, stripHtml } from "./util";

/**
 * Public job-search APIs of two ATSs, filtered to Pakistan: every employer on them, no per-company slugs.
 * Workable: ~1,000 Pakistan jobs from ~80 employers. SmartRecruiters: Delivery Hero (foodpanda), Metro, Devsinc…
 */

const date = (s: string | undefined) => {
  const d = s ? new Date(s) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

// ── Workable (jobs.workable.com) ────────────────────────────────────────────

interface WorkableJob {
  id: string;
  title: string;
  url: string;
  created?: string;
  employmentType?: string;
  workplace?: string;
  location?: { city?: string; subregion?: string; countryName?: string };
  company?: { title?: string; website?: string };
  description?: string;
}
interface WorkablePage {
  jobs?: WorkableJob[];
  nextPageToken?: string;
}

export function parseWorkableSearch(r: WorkablePage): RawJob[] {
  return (r.jobs ?? [])
    .filter((j) => j.location?.countryName === "Pakistan" && j.title && j.company?.title && j.url) // remote jobs open to Pakistan come back too
    .map((j) => {
      const location = [j.location?.city, "Pakistan"].filter(Boolean).join(", ");
      const description = stripHtml(j.description);
      const t = detectJobType(j.title, `${j.employmentType ?? ""} ${description}`);
      return {
        source: "workablesearch",
        externalId: j.id,
        url: j.url,
        applyUrl: j.url,
        title: j.title,
        company: j.company!.title!,
        companyDomain: j.company?.website ? new URL(j.company.website.startsWith("http") ? j.company.website : `https://${j.company.website}`).hostname.replace(/^www\./, "") : null,
        location,
        remote: j.workplace === "remote" || detectRemote(location, description),
        jobType: t,
        description,
        ats: "workable",
        postedAt: date(j.created),
      };
    });
}

const workableUrl = (query: string, location: string, token?: string) =>
  `https://jobs.workable.com/api/v1/jobs?${new URLSearchParams({ ...(query ? { query } : {}), location, ...(token ? { pageToken: token } : {}) })}`;
// Page n+1 needs page n's token. The crawler pages in order, so remembering the last chain is enough.
const tokens: (string | undefined)[] = [];

export const workableSearchSource: JobSource = {
  id: "workablesearch",
  name: "Workable (all employers in Pakistan)",
  region: "pk",
  kind: "public job-search API: every Workable employer hiring in Pakistan",
  async search(q) {
    if (outside(q, ["pk"])) return [];
    const loc = where(q) && !/^pakistan$/i.test(where(q)) ? `${where(q).split(",")[0]}, Pakistan` : "Pakistan";
    const jobs: RawJob[] = [];
    for (const k of terms(q)) {
      if (q.deadline && Date.now() > q.deadline) break;
      const url = workableUrl(k, loc);
      for (const j of parseWorkableSearch(await cached(`workablesearch:${url}`, () => fetchJson<WorkablePage>(url)))) if (!jobs.some((x) => x.url === j.url)) jobs.push(j);
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
  async latest(n) {
    if (n > 1 && !tokens[n]) return [];
    const r = await fetchJson<WorkablePage>(workableUrl("", "Pakistan", n > 1 ? tokens[n] : undefined));
    tokens[n + 1] = r.nextPageToken;
    return parseWorkableSearch(r);
  },
};

// ── SmartRecruiters (jobs.smartrecruiters.com) ──────────────────────────────

interface SrJob {
  id: string;
  name: string;
  company?: { identifier?: string; name?: string };
  releasedDate?: string;
  location?: { city?: string; region?: string; country?: string; remote?: boolean };
  typeOfEmployment?: { label?: string } | string;
  applyUrl?: string;
}

export function parseSrSearch(r: { content?: SrJob[] }): RawJob[] {
  return (r.content ?? [])
    .filter((j) => j.location?.country === "pk" && j.name && j.company?.name && j.applyUrl)
    .map((j) => {
      const location = [j.location?.city, "Pakistan"].filter(Boolean).join(", ");
      const type = typeof j.typeOfEmployment === "string" ? j.typeOfEmployment : (j.typeOfEmployment?.label ?? "");
      return {
        source: "srsearch",
        externalId: j.id,
        url: j.applyUrl!,
        applyUrl: j.applyUrl!,
        title: j.name,
        company: j.company!.name!,
        location,
        remote: !!j.location?.remote,
        jobType: detectJobType(j.name, type),
        description: "",
        ats: "smartrecruiters",
        postedAt: date(j.releasedDate),
      };
    });
}

// Its search caps at 100 results and ignores paging and location filters; the keyword matches location text, so one
// query per city covers the country.
const SR_KEYWORDS = ["pakistan", "lahore", "karachi", "islamabad", "rawalpindi", "faisalabad"];
const srPage = (k: string, ttl?: number) => {
  const url = `https://jobs.smartrecruiters.com/sr-jobs/search?keyword=${enc(k)}&limit=100`;
  return cached(`srsearch:${url}`, async () => parseSrSearch(await fetchJson(url)), ttl);
};

export const srSearchSource: JobSource = {
  id: "srsearch",
  name: "SmartRecruiters (all employers in Pakistan)",
  region: "pk",
  kind: "public job-search API: Delivery Hero (foodpanda), Metro, Devsinc and more",
  async search(q) {
    if (outside(q, ["pk"])) return [];
    const jobs: RawJob[] = [];
    for (const k of SR_KEYWORDS) {
      if (q.deadline && Date.now() > q.deadline) break;
      for (const j of await srPage(k)) if (!jobs.some((x) => x.url === j.url)) jobs.push(j);
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
  // One "page" = every city query: they aren't older pages, so the crawler's stop-when-nothing-new must not skip any.
  async latest(n) {
    if (n > 1) return [];
    const all = (await Promise.all(SR_KEYWORDS.map((k) => srPage(k, 2 * 60_000)))).flat();
    return all.filter((j, i) => all.findIndex((x) => x.url === j.url) === i);
  },
};
