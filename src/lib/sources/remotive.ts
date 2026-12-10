import type { JobSource, RawJob } from "./types";
import { detectJobType, fetchJson, matchesQuery, stripHtml } from "./util";

/** remotive.com public API (remote jobs only). Their terms ask to link back to the job URL, which we keep as `url`. */

interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

const TYPE: Record<string, string> = { full_time: "fulltime", part_time: "parttime", contract: "contract", freelance: "contract", internship: "internship" };

export function mapRemotive(jobs: RemotiveJob[]): RawJob[] {
  return jobs.map((j) => {
    const fromTitle = detectJobType(j.title);
    return {
      source: "remotive",
      externalId: String(j.id),
      url: j.url,
      applyUrl: j.url,
      title: j.title,
      company: j.company_name,
      location: j.candidate_required_location || "Remote",
      remote: true,
      jobType: fromTitle !== "unknown" ? fromTitle : (TYPE[j.job_type ?? ""] ?? "unknown"),
      description: stripHtml(j.description),
      salary: j.salary || null,
      ats: "other",
      // Timestamps come without a zone; they are UTC.
      postedAt: j.publication_date ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(j.publication_date) ? j.publication_date : `${j.publication_date}Z`) : null,
    };
  });
}

export const remotiveSource: JobSource = {
  id: "remotive",
  region: "remote",
  name: "Remotive",
  kind: "free public API, remote only",
  async latest(n) {
    return n === 1 ? mapRemotive((await fetchJson<{ jobs: RemotiveJob[] }>("https://remotive.com/api/remote-jobs")).jobs ?? []) : [];
  },
  async search(q) {
    // One request per keyword group (Remotive searches a single phrase); Remotive did the keyword matching.
    const groups = q.keywords.split(",").map((g) => g.trim()).filter(Boolean).slice(0, 3);
    const seen = new Set<string>();
    const jobs: RawJob[] = [];
    for (const term of groups.length ? groups : [""]) {
      const data = await fetchJson<{ jobs: RemotiveJob[] }>(`https://remotive.com/api/remote-jobs?${new URLSearchParams({ search: term, limit: "100" })}`);
      for (const j of mapRemotive(data.jobs ?? [])) {
        if (seen.has(j.externalId!)) continue;
        seen.add(j.externalId!);
        jobs.push(j);
      }
    }
    // Remotive's search is loose ("react" returns unrelated jobs), so a group's words must appear in title or text.
    const hit = (j: RawJob) => {
      const hay = `${j.title} ${j.description}`.toLowerCase();
      return !groups.length || groups.some((g) => g.toLowerCase().split(/\s+/).every((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(hay)));
    };
    return jobs
      .filter((j) => hit(j) && matchesQuery(j, { ...q, keywords: "" }))
      .slice(0, q.limit);
  },
};
