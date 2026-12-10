import { latestBoards, searchBoards, toDate, type Board } from "./ats-common";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, fetchJson, stripHtml } from "./util";

const API = "https://api.lever.co/v0/postings";

interface LeverJob {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl: string;
  createdAt?: number;
  workplaceType?: string;
  categories?: { commitment?: string; location?: string; allLocations?: string[] };
  descriptionPlain?: string;
  description?: string;
  lists?: { text: string; content: string }[];
  additionalPlain?: string;
  salaryRange?: { min?: number; max?: number; currency?: string; interval?: string };
}

function commitmentType(c: string | undefined): string | null {
  if (!c) return null;
  if (/intern/i.test(c)) return "internship";
  if (/part/i.test(c)) return "parttime";
  if (/contract|temp|freelance/i.test(c)) return "contract";
  if (/full/i.test(c)) return "fulltime";
  return null;
}

export function mapLever(j: LeverJob, b: Board): RawJob {
  const description = [
    j.descriptionPlain ?? stripHtml(j.description),
    ...(j.lists ?? []).map((l) => `${l.text}\n${stripHtml(l.content)}`),
    j.additionalPlain ?? "",
  ]
    .filter(Boolean)
    .join("\n\n")
    .trim();
  const location = j.categories?.allLocations?.join(" / ") || j.categories?.location || "";
  const s = j.salaryRange;
  return {
    source: "lever",
    externalId: `${b.slug}:${j.id}`,
    url: j.hostedUrl,
    applyUrl: j.applyUrl,
    title: j.text.trim(),
    company: b.name,
    companyDomain: b.domain,
    location,
    remote: j.workplaceType === "remote" || detectRemote(location, description),
    jobType: detectJobType(j.text, description) !== "unknown" ? detectJobType(j.text, description) : commitmentType(j.categories?.commitment) ?? "unknown",
    description,
    salary: s?.min ? `${s.currency ?? ""} ${s.min}${s.max ? `-${s.max}` : ""}${s.interval ? ` ${s.interval}` : ""}`.trim() : null,
    ats: "lever",
    postedAt: toDate(j.createdAt),
  };
}

export async function leverJob(slug: string, id: string, b?: Partial<Board>): Promise<RawJob> {
  const j = await fetchJson<LeverJob>(`${API}/${encodeURIComponent(slug)}/${encodeURIComponent(id)}?mode=json`);
  return mapLever(j, { slug, name: b?.name ?? slug, domain: b?.domain ?? null });
}

async function leverBoard(b: Board): Promise<RawJob[]> {
  const jobs = await cached(`lever:${b.slug}`, () => fetchJson<LeverJob[]>(`${API}/${encodeURIComponent(b.slug)}?mode=json`));
  return jobs.map((j) => mapLever(j, b));
}

export const leverSource: JobSource = {
  id: "lever",
  region: "ats",
  name: "Lever",
  kind: "free, public job-board API",
  async search(q) {
    return searchBoards("lever", q, leverBoard);
  },
  async latest(page) {
    return latestBoards("lever", page, leverBoard);
  },
};
