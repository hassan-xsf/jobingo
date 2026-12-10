import { latestBoards, searchBoards, toDate, type Board } from "./ats-common";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, fetchJson } from "./util";

interface BreezyLocation {
  name?: string;
  city?: string;
  country?: { name?: string };
  is_remote?: boolean;
}

interface BreezyJob {
  id: string;
  friendly_id: string;
  name: string;
  url: string;
  published_date?: string;
  type?: { id?: string };
  location?: BreezyLocation;
  locations?: BreezyLocation[];
  salary?: string;
  company?: { name?: string };
}

const EMPLOYMENT: Record<string, string> = { fullTime: "fulltime", partTime: "parttime", contract: "contract", temporary: "contract", internship: "internship" };

// The public board JSON has no description; pipeline/describe.ts fills it in from the job page later.
export function mapBreezy(j: BreezyJob, b: Board): RawJob {
  const locs = j.locations?.length ? j.locations : j.location ? [j.location] : [];
  const remote = locs.some((l) => l.is_remote);
  const location = [...new Set(locs.map((l) => [l.city, l.country?.name].filter(Boolean).join(", ") || l.name || ""))].filter(Boolean).join(" / ") + (remote ? " (Remote)" : "");
  const detected = detectJobType(j.name);
  return {
    source: "breezy",
    externalId: `${b.slug}:${j.id}`,
    url: j.url,
    applyUrl: `${j.url}/apply`,
    title: j.name.trim(),
    company: j.company?.name || b.name,
    companyDomain: b.domain,
    location: location.trim(),
    remote: remote || /remote/i.test(location),
    jobType: detected !== "unknown" ? detected : EMPLOYMENT[j.type?.id ?? ""] ?? "unknown",
    description: "",
    salary: j.salary || null,
    ats: "breezy",
    postedAt: toDate(j.published_date),
  };
}

export async function breezyBoard(slug: string): Promise<BreezyJob[]> {
  return cached(`breezy:${slug}`, () => fetchJson<BreezyJob[]>(`https://${encodeURIComponent(slug)}.breezy.hr/json`));
}

const fetchBoard = async (b: Board) => (await breezyBoard(b.slug)).map((j) => mapBreezy(j, b));

export const breezySource: JobSource = {
  id: "breezy",
  region: "ats",
  name: "Breezy HR",
  kind: "free, public job-board API",
  search: (q) => searchBoards("breezy", q, fetchBoard),
  latest: (page) => latestBoards("breezy", page, fetchBoard),
};
