import { latestBoards, searchBoards, toDate, type Board } from "./ats-common";
import { agoToDate } from "./remote-boards";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, fetchJson, HttpError, pLimit, stripHtml } from "./util";

/**
 * Workday career sites through their public CXS JSON API (what the site's own search page calls).
 * A board slug is "{tenant}.{wdN}/{site}", e.g. "gsk.wd5/GSKCareers" for https://gsk.wd5.myworkdayjobs.com/GSKCareers.
 */

export interface WorkdayPosting {
  title: string;
  externalPath: string;
  locationsText?: string;
  postedOn?: string;
  remoteType?: string;
}

interface WorkdayDetail {
  jobPostingInfo?: {
    title?: string;
    jobDescription?: string;
    location?: string;
    additionalLocations?: string[];
    startDate?: string;
    timeType?: string;
    remoteType?: string;
  };
}

const site = (slug: string) => {
  const [host, name] = slug.split("/");
  const origin = `https://${host}.myworkdayjobs.com`;
  return { origin, name, cxs: `${origin}/wday/cxs/${host.split(".")[0]}/${name}` };
};

/** "Islamabad, PK" → "Islamabad, Pakistan" so the Pakistan filter sees it; other countries stay as they are. */
const place = (s = "") => s.replace(/,\s*PK$/, ", Pakistan").trim();

/** "Posted Today" / "Posted Yesterday" / "Posted 3 Days Ago" ("30+ Days Ago" stays unknown). */
const wdDate = (s = "", now = Date.now()) => (/today/i.test(s) ? new Date(now) : /yesterday/i.test(s) ? new Date(now - 86_400_000) : agoToDate(s, now));

export function mapWorkday(p: WorkdayPosting, b: Board, now = Date.now()): RawJob {
  const s = site(b.slug);
  const location = place(p.locationsText);
  const url = `${s.origin}/en-US/${s.name}${p.externalPath}`;
  return {
    source: "workday",
    externalId: `${b.slug}:${p.externalPath.split("_").pop()}`,
    url,
    applyUrl: url,
    title: p.title.replace(/\s+/g, " ").trim(),
    company: b.name,
    companyDomain: b.domain,
    location,
    remote: /remote/i.test(p.remoteType ?? "") || detectRemote(location),
    jobType: detectJobType(p.title),
    description: "",
    ats: "workday",
    postedAt: wdDate(p.postedOn, now),
  };
}

const TIME: Record<string, string> = { "full time": "fulltime", "part time": "parttime" };

/** Fill in a job from its detail: description, every location, exact start date, full/part time. */
export function withWorkdayDetail(j: RawJob, d: WorkdayDetail): RawJob {
  const i = d.jobPostingInfo;
  if (!i) return j;
  const description = stripHtml(i.jobDescription);
  const location = [i.location, ...(i.additionalLocations ?? [])].filter(Boolean).map((l) => place(l)).join(" / ") || j.location;
  const detected = detectJobType(j.title, description);
  return {
    ...j,
    description,
    location,
    remote: j.remote || /remote/i.test(i.remoteType ?? "") || detectRemote(location, description),
    jobType: detected !== "unknown" ? detected : TIME[(i.timeType ?? "").toLowerCase()] ?? "unknown",
    postedAt: toDate(i.startDate) ?? j.postedAt,
  };
}

/** A Workday site under maintenance redirects (303 → community.workday.com/maintenance-page): skip it quietly. */
async function cxs<T>(url: string, init: RequestInit = {}): Promise<T | null> {
  try {
    return await fetchJson<T>(url, { ...init, redirect: "manual" });
  } catch (err) {
    // Browsers report a manual redirect as status 0.
    if (err instanceof HttpError && (err.status === 0 || (err.status >= 300 && err.status < 400))) return null;
    throw err;
  }
}

/** Search one site; Workday serves 20 per request. */
async function postings(slug: string, searchText: string, pages: number): Promise<WorkdayPosting[]> {
  return cached(`workday:${slug}:${searchText.toLowerCase()}`, async () => {
    const out: WorkdayPosting[] = [];
    for (let offset = 0; offset < pages * 20; offset += 20) {
      const r = await cxs<{ total?: number; jobPostings?: WorkdayPosting[] }>(`${site(slug).cxs}/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: 20, offset, searchText, appliedFacets: {} }),
      });
      out.push(...(r?.jobPostings ?? []));
      if (!r?.jobPostings?.length || offset + 20 >= (r.total ?? 0)) break;
    }
    return out;
  });
}

async function detail(j: RawJob): Promise<RawJob> {
  const slug = j.externalId!.slice(0, j.externalId!.lastIndexOf(":"));
  const path = new URL(j.url).pathname.split(`/${site(slug).name}`)[1];
  try {
    const d = await cached(`workday:detail:${j.url}`, () => cxs<WorkdayDetail>(`${site(slug).cxs}${path}`), 6 * 3600_000);
    return d ? withWorkdayDetail(j, d) : j;
  } catch {
    return j;
  }
}

/** One posting by its path ("/job/Karachi/Title_R-123"), for ATS web search hits. Null when gone or under maintenance. */
export async function workdayJob(b: Board, path: string): Promise<RawJob | null> {
  const d = await cached(`workday:job:${b.slug}${path}`, () => cxs<WorkdayDetail>(`${site(b.slug).cxs}${path}`), 6 * 3600_000);
  const i = d?.jobPostingInfo;
  return i?.title ? withWorkdayDetail(mapWorkday({ title: i.title, externalPath: path, locationsText: i.location, remoteType: i.remoteType }, b), d!) : null;
}

const details = (jobs: RawJob[]) => {
  const limit = pLimit(4);
  return Promise.all(jobs.map((j) => (j.description ? j : limit(() => detail(j)))));
};

export const workdaySource: JobSource = {
  id: "workday",
  region: "ats",
  name: "Workday",
  kind: "free, public career-site API (big employers: Unilever, GSK, PwC…)",
  async search(q) {
    const groups = q.keywords.split(",").map((g) => g.trim()).filter(Boolean).slice(0, 2);
    return searchBoards(
      "workday",
      q,
      async (b) => {
        const seen = new Set<string>();
        return (await Promise.all((groups.length ? groups : [""]).map((g) => postings(b.slug, g, 1))))
          .flat()
          .filter((p) => !seen.has(p.externalPath) && seen.add(p.externalPath))
          .map((p) => mapWorkday(p, b));
      },
      details,
    );
  },
  // Global sites: only the Pakistan and remote searches. "3 Locations" can't be judged from the list, so read those.
  async latest(page) {
    return latestBoards(
      "workday",
      page,
      async (b) => {
        const seen = new Set<string>();
        const jobs = [...(await postings(b.slug, "Pakistan", 3)), ...(await postings(b.slug, "remote", 1))]
          .filter((p) => !seen.has(p.externalPath) && seen.add(p.externalPath))
          .map((p) => mapWorkday(p, b));
        return Promise.all(jobs.map((j) => (/^\d+ locations$/i.test(j.location ?? "") ? detail(j) : j)));
      },
      details,
    );
  },
};
