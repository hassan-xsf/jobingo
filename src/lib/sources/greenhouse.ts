import { searchBoards, toDate, type Board } from "./ats-common";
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

export const greenhouseSource: JobSource = {
  id: "greenhouse",
  region: "ats",
  name: "Greenhouse",
  kind: "free, public job-board API",
  async search(q) {
    return searchBoards(
      "greenhouse",
      q,
      // List without content (light), then fetch content only for the matched jobs.
      async (b) => {
        const data = await cached(`gh:${b.slug}`, () => fetchJson<{ jobs: GhJob[] }>(`${API}/${encodeURIComponent(b.slug)}/jobs`));
        return data.jobs.map((j) => mapGreenhouse(j, b));
      },
      async (jobs) => {
        const limit = pLimit(4);
        return Promise.all(
          jobs.map((j) =>
            limit(async () => {
              const [slug, id] = j.externalId!.split(":");
              try {
                const full = await cached(`gh:${slug}:${id}`, () => greenhouseJob(slug, id, { name: j.company, domain: j.companyDomain }));
                return { ...full, company: j.company };
              } catch {
                return j;
              }
            }),
          ),
        );
      },
    );
  },
};
