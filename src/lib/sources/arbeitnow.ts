import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, fetchJson, matchesQuery, stripHtml } from "./util";

/** arbeitnow.com free job-board API (mostly Germany/EU, many remote). 300 jobs per page, newest first. */

interface ArbeitnowJob {
  slug: string;
  company_name: string;
  title: string;
  description?: string;
  remote?: boolean;
  url: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  created_at?: number;
}

const PAGES = 3;

function typeOf(title: string, types: string[]): string {
  const t = detectJobType(title);
  if (t !== "unknown") return t;
  const s = types.join(" ").toLowerCase();
  if (/praktikum|internship|werkstudent/.test(s)) return "internship";
  if (/teilzeit|part.time/.test(s)) return "parttime";
  // \b so "unbefristet" (permanent) isn't read as "befristet" (fixed-term).
  if (/freelance|\bbefristet|contract/.test(s)) return "contract";
  if (/vollzeit|full.time|unbefristet/.test(s)) return "fulltime";
  return "unknown";
}

export function mapArbeitnow(jobs: ArbeitnowJob[]): RawJob[] {
  return jobs.map((j) => {
    const description = stripHtml(j.description);
    return {
      source: "arbeitnow",
      externalId: j.slug,
      url: j.url,
      applyUrl: j.url,
      title: j.title,
      company: j.company_name,
      location: j.location ?? "",
      remote: !!j.remote || detectRemote(j.location, description),
      jobType: typeOf(j.title, j.job_types ?? []),
      description,
      ats: "other",
      postedAt: j.created_at ? new Date(j.created_at * 1000) : null,
    };
  });
}

export const arbeitnowSource: JobSource = {
  id: "arbeitnow",
  region: "global",
  name: "Arbeitnow",
  kind: "free public API (EU focus)",
  async search(q) {
    const all: RawJob[] = [];
    for (let page = 1; page <= PAGES; page++) {
      const data = await cached(`arbeitnow:${page}`, () => fetchJson<{ data: ArbeitnowJob[] }>(`https://www.arbeitnow.com/api/job-board-api?page=${page}`));
      const jobs = mapArbeitnow(data.data ?? []);
      all.push(...jobs);
      // Newest first: once a page is older than the window, later pages are too.
      const last = jobs[jobs.length - 1]?.postedAt;
      if (!jobs.length || (q.maxAgeDays > 0 && last && Date.now() - last.getTime() > q.maxAgeDays * 86_400_000)) break;
    }
    return all.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
};
