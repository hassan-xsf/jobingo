import { latestBoards, searchBoards, toDate, type Board } from "./ats-common";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, fetchJson, stripHtml } from "./util";

// v1 widget API: public, GET, includes descriptions with details=true (v3 is POST + paginated, no body text).
const API = "https://apply.workable.com/api/v1/widget/accounts";

interface WorkableJob {
  title: string;
  shortcode: string;
  employment_type?: string;
  telecommuting?: boolean;
  url: string;
  application_url?: string;
  published_on?: string;
  created_at?: string;
  city?: string;
  state?: string;
  country?: string;
  description?: string;
}

function employment(t: string | undefined): string | null {
  if (!t) return null;
  if (/intern/i.test(t)) return "internship";
  if (/part/i.test(t)) return "parttime";
  if (/contract|temp/i.test(t)) return "contract";
  if (/full/i.test(t)) return "fulltime";
  return null;
}

export function mapWorkable(j: WorkableJob, b: Board): RawJob {
  const description = stripHtml(j.description);
  const location = [j.city, j.state, j.country].filter(Boolean).join(", ") + (j.telecommuting ? " (Remote)" : "");
  const detected = detectJobType(j.title, description);
  return {
    source: "workable",
    externalId: `${b.slug}:${j.shortcode}`,
    url: j.url,
    applyUrl: j.application_url ?? `${j.url}/apply`,
    title: j.title.trim(),
    company: b.name,
    companyDomain: b.domain,
    location,
    remote: !!j.telecommuting || detectRemote(location, description),
    jobType: detected !== "unknown" ? detected : employment(j.employment_type) ?? "unknown",
    description,
    ats: "workable",
    postedAt: toDate(j.published_on ?? j.created_at),
  };
}

async function workableBoard(b: Board): Promise<RawJob[]> {
  const data = await cached(`workable:${b.slug}`, () => fetchJson<{ name?: string; jobs: WorkableJob[] }>(`${API}/${encodeURIComponent(b.slug)}?details=true`));
  return data.jobs.map((j) => mapWorkable(j, { ...b, name: data.name || b.name }));
}

export const workableSource: JobSource = {
  id: "workable",
  region: "ats",
  name: "Workable",
  kind: "free, public job-board API",
  async search(q) {
    return searchBoards("workable", q, workableBoard);
  },
  async latest(page) {
    return latestBoards("workable", page, workableBoard);
  },
};
