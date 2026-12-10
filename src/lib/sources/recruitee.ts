import { latestBoards, searchBoards, toDate, type Board } from "./ats-common";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, fetchJson, stripHtml } from "./util";

interface RecruiteeOffer {
  id: number;
  slug: string;
  title: string;
  company_name?: string;
  careers_url: string;
  careers_apply_url?: string;
  description?: string;
  requirements?: string;
  city?: string;
  state_name?: string;
  country?: string;
  locations?: { city?: string; state?: string; country?: string }[];
  remote?: boolean;
  employment_type_code?: string;
  published_at?: string;
  salary?: { min?: string | number | null; max?: string | number | null; currency?: string | null; period?: string | null };
}

const EMPLOYMENT: Record<string, string> = { fulltime: "fulltime", fulltime_permanent: "fulltime", fulltime_fixed_term: "fulltime", parttime: "parttime", parttime_permanent: "parttime", parttime_fixed_term: "parttime", contract: "contract", freelance: "contract", temporary: "contract", internship: "internship", traineeship: "internship" };

const place = (l: { city?: string; state?: string; country?: string }) =>
  [...new Set([l.city, l.state, l.country].map((x) => x?.trim()).filter((x) => x && !/^(remote|any)$/i.test(x)))].join(", ");

export function mapRecruitee(o: RecruiteeOffer, b: Board): RawJob {
  const description = [stripHtml(o.description), stripHtml(o.requirements)].filter(Boolean).join("\n\n");
  const places = o.locations?.length ? o.locations.map(place) : [place({ city: o.city, state: o.state_name, country: o.country })];
  const location = [...new Set(places.filter(Boolean))].join(" / ") + (o.remote ? " (Remote)" : "");
  const detected = detectJobType(o.title, description);
  const s = o.salary;
  return {
    source: "recruitee",
    externalId: `${b.slug}:${o.id}`,
    url: o.careers_url,
    applyUrl: o.careers_apply_url ?? o.careers_url,
    title: o.title.trim(),
    company: o.company_name || b.name,
    companyDomain: b.domain,
    location: location.trim(),
    remote: !!o.remote || detectRemote(location, description),
    jobType: detected !== "unknown" ? detected : EMPLOYMENT[o.employment_type_code ?? ""] ?? "unknown",
    description,
    salary: s?.min ? `${s.currency ?? ""} ${s.min}${s.max ? `-${s.max}` : ""}${s.period ? ` ${s.period}` : ""}`.trim() : null,
    ats: "recruitee",
    postedAt: toDate(o.published_at),
  };
}

export async function recruiteeBoard(slug: string): Promise<RecruiteeOffer[]> {
  return (await cached(`recruitee:${slug}`, () => fetchJson<{ offers: RecruiteeOffer[] }>(`https://${encodeURIComponent(slug)}.recruitee.com/api/offers/`))).offers;
}

const fetchBoard = async (b: Board) => (await recruiteeBoard(b.slug)).map((o) => mapRecruitee(o, b));

export const recruiteeSource: JobSource = {
  id: "recruitee",
  region: "ats",
  name: "Recruitee",
  kind: "free, public job-board API",
  search: (q) => searchBoards("recruitee", q, fetchBoard),
  latest: (page) => latestBoards("recruitee", page, fetchBoard),
};
