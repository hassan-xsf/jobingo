import { latestBoards, searchBoards, toDate, type Board } from "./ats-common";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, fetchJson, stripHtml } from "./util";

const API = "https://api.ashbyhq.com/posting-api/job-board";

interface AshbyJob {
  id: string;
  title: string;
  location?: string;
  secondaryLocations?: { location?: string }[];
  employmentType?: string;
  isRemote?: boolean;
  isListed?: boolean;
  publishedAt?: string;
  jobUrl: string;
  applyUrl?: string;
  descriptionPlain?: string;
  descriptionHtml?: string;
  compensation?: { scrapeableCompensationSalarySummary?: string; compensationTierSummary?: string };
}

const EMPLOYMENT: Record<string, string> = { FullTime: "fulltime", PartTime: "parttime", Intern: "internship", Contract: "contract", Temporary: "contract" };

export function mapAshby(j: AshbyJob, b: Board): RawJob {
  const description = j.descriptionPlain?.trim() || stripHtml(j.descriptionHtml);
  const location = [j.location, ...(j.secondaryLocations ?? []).map((l) => l.location)].filter(Boolean).join(" / ");
  const detected = detectJobType(j.title, description);
  return {
    source: "ashby",
    externalId: `${b.slug}:${j.id}`,
    url: j.jobUrl,
    applyUrl: j.applyUrl ?? `${j.jobUrl}/application`,
    title: j.title.trim(),
    company: b.name,
    companyDomain: b.domain,
    location,
    remote: !!j.isRemote || /remote/i.test(location),
    jobType: detected !== "unknown" ? detected : EMPLOYMENT[j.employmentType ?? ""] ?? "unknown",
    description,
    salary: j.compensation?.scrapeableCompensationSalarySummary ?? j.compensation?.compensationTierSummary ?? null,
    ats: "ashby",
    postedAt: toDate(j.publishedAt),
  };
}

export async function ashbyBoard(slug: string): Promise<AshbyJob[]> {
  const data = await cached(`ashby:${slug}`, () => fetchJson<{ jobs: AshbyJob[] }>(`${API}/${encodeURIComponent(slug)}?includeCompensation=true`));
  return data.jobs.filter((j) => j.isListed !== false);
}

export const ashbySource: JobSource = {
  id: "ashby",
  region: "ats",
  name: "Ashby",
  kind: "free, public job-board API",
  async search(q) {
    return searchBoards("ashby", q, async (b) => (await ashbyBoard(b.slug)).map((j) => mapAshby(j, b)));
  },
  async latest(page) {
    return latestBoards("ashby", page, async (b) => (await ashbyBoard(b.slug)).map((j) => mapAshby(j, b)));
  },
};
