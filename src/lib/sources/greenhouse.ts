import { latestBoards, searchBoards, toDate, type Board } from "./ats-common";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, domainOf, fetchJson, pLimit, stripHtml } from "./util";

const API = "https://boards-api.greenhouse.io/v1/boards";

interface GhJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name?: string };
  updated_at?: string;
  first_published?: string;
  company_name?: string;
  content?: string;
}

export function mapGreenhouse(j: GhJob, b: Board): RawJob {
  const description = stripHtml(j.content);
  const location = j.location?.name ?? "";
  const siteDomain = domainOf(j.absolute_url);
  return {
    source: "greenhouse",
    externalId: `${b.slug}:${j.id}`,
    url: j.absolute_url,
    applyUrl: `https://job-boards.greenhouse.io/${b.slug}/jobs/${j.id}`,
    title: j.title.trim(),
    company: j.company_name || b.name,
    companyDomain: b.domain ?? (siteDomain && !siteDomain.endsWith("greenhouse.io") ? siteDomain : null),
    location,
    remote: detectRemote(location, description),
    jobType: detectJobType(j.title, description),
    description,
    ats: "greenhouse",
    postedAt: toDate(j.first_published ?? j.updated_at),
  };
}

/** One posting with full content. Used by ats-discovery too. */
export async function greenhouseJob(slug: string, id: string | number, b?: Partial<Board>): Promise<RawJob> {
  const j = await fetchJson<GhJob>(`${API}/${encodeURIComponent(slug)}/jobs/${id}`);
  return mapGreenhouse(j, { slug, name: b?.name ?? j.company_name ?? slug, domain: b?.domain ?? null });
}

const listBoard = async (b: Board): Promise<RawJob[]> => {
  const data = await cached(`gh:${b.slug}`, () => fetchJson<{ jobs: GhJob[] }>(`${API}/${encodeURIComponent(b.slug)}/jobs`));
  return data.jobs.map((j) => mapGreenhouse(j, b));
};

/** Content for the given jobs only: `?content=true` on a big board is >10 MB, the list without it is light. */
async function withContent(jobs: RawJob[]): Promise<RawJob[]> {
  const limit = pLimit(4);
  return Promise.all(
    jobs.map((j) =>
      limit(async () => {
        const [slug, id] = j.externalId!.split(":");
        try {
          // Long TTL: postings rarely change, and the crawler revisits the same jobs every board rotation.
          const full = await cached(`gh:${slug}:${id}`, () => greenhouseJob(slug, id, { name: j.company, domain: j.companyDomain }), 6 * 3600_000);
          return { ...full, company: j.company };
        } catch {
          return j;
        }
      }),
    ),
  );
}

export const greenhouseSource: JobSource = {
  id: "greenhouse",
  region: "ats",
  name: "Greenhouse",
  kind: "free, public job-board API",
  search: (q) => searchBoards("greenhouse", q, listBoard, withContent),
  latest: (page) => latestBoards("greenhouse", page, listBoard, withContent),
};
