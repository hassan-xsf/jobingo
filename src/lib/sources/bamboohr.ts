import { latestBoards, searchBoards, toDate, type Board } from "./ats-common";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, fetchJson, pLimit, stripHtml } from "./util";

interface BambooLocation {
  city?: string | null;
  state?: string | null;
  addressCountry?: string | null;
}

interface BambooJob {
  id: string;
  jobOpeningName: string;
  employmentStatusLabel?: string | null;
  location?: BambooLocation;
  atsLocation?: { city?: string | null; state?: string | null; country?: string | null };
  isRemote?: boolean | null;
  /** "0" on site, "1" remote, "2" hybrid */
  locationType?: string | null;
}

interface BambooDetail {
  result?: { jobOpening?: BambooJob & { description?: string; datePosted?: string; location?: BambooLocation } };
}

const host = (slug: string) => `https://${encodeURIComponent(slug)}.bamboohr.com`;

const TYPE = (s = "") => (/intern/i.test(s) ? "internship" : /part/i.test(s) ? "parttime" : /contract|temp|freelance/i.test(s) ? "contract" : /full/i.test(s) ? "fulltime" : "unknown");

export function mapBamboo(j: BambooJob, b: Board): RawJob {
  const l = j.location ?? {};
  const a = j.atsLocation ?? {};
  const remote = !!j.isRemote || j.locationType === "1";
  const place = [...new Set([l.city ?? a.city, l.state ?? a.state, l.addressCountry ?? a.country].filter(Boolean))].join(", ");
  const location = place ? `${place}${remote ? " (Remote)" : ""}` : remote ? "Remote" : "";
  const detected = detectJobType(j.jobOpeningName);
  const url = `${host(b.slug)}/careers/${j.id}`;
  return {
    source: "bamboohr",
    externalId: `${b.slug}:${j.id}`,
    url,
    applyUrl: url,
    title: j.jobOpeningName.trim(),
    company: b.name,
    companyDomain: b.domain,
    location,
    remote: remote || detectRemote(location),
    jobType: detected !== "unknown" ? detected : TYPE(j.employmentStatusLabel ?? ""),
    description: "",
    ats: "bamboohr",
    postedAt: null,
  };
}

/** The list has no description or date: the detail adds both, plus the country. */
export function withBambooDetail(j: RawJob, d: BambooDetail, b: Board): RawJob {
  const o = d.result?.jobOpening;
  if (!o) return j;
  const full = mapBamboo({ ...o, id: j.externalId!.split(":").pop()! }, b);
  const description = stripHtml(o.description);
  const detected = detectJobType(full.title, description);
  return { ...full, description, jobType: detected !== "unknown" ? detected : full.jobType, postedAt: toDate(o.datePosted) };
}

export async function bambooBoard(slug: string): Promise<BambooJob[]> {
  return (await cached(`bamboohr:${slug}`, () => fetchJson<{ result?: BambooJob[] }>(`${host(slug)}/careers/list`))).result ?? [];
}

const board = (j: RawJob): Board => ({ slug: j.externalId!.slice(0, j.externalId!.lastIndexOf(":")), name: j.company, domain: j.companyDomain ?? null });

/** Detail calls for the matched jobs only. */
async function details(jobs: RawJob[]): Promise<RawJob[]> {
  const limit = pLimit(4);
  return Promise.all(
    jobs.map((j) =>
      limit(async () => {
        const b = board(j);
        try {
          const d = await cached(`bamboohr:${j.externalId}`, () => fetchJson<BambooDetail>(`${host(b.slug)}/careers/${j.externalId!.split(":").pop()}/detail`), 6 * 3600_000);
          return withBambooDetail(j, d, b);
        } catch {
          return j;
        }
      }),
    ),
  );
}

/** One posting, for ATS web search hits. */
export async function bambooJob(b: Board, id: string): Promise<RawJob> {
  const d = await cached(`bamboohr:${b.slug}:${id}`, () => fetchJson<BambooDetail>(`${host(b.slug)}/careers/${id}/detail`), 6 * 3600_000);
  return withBambooDetail(mapBamboo({ id, jobOpeningName: d.result?.jobOpening?.jobOpeningName ?? "" }, b), d, b);
}

const fetchBoard = async (b: Board) => (await bambooBoard(b.slug)).map((j) => mapBamboo(j, b));

export const bamboohrSource: JobSource = {
  id: "bamboohr",
  region: "ats",
  name: "BambooHR",
  kind: "free, public careers-page API",
  search: (q) => searchBoards("bamboohr", q, fetchBoard, details),
  latest: (page) => latestBoards("bamboohr", page, fetchBoard, details),
};
