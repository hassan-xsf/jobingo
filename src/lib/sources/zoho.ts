import { latestBoards, searchBoards, type Board } from "./ats-common";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, fetchJson, stripHtml } from "./util";

interface ZohoJob {
  id: string;
  Posting_Title: string;
  $url: string;
  City?: string | null;
  State?: string | null;
  Country?: string | null;
  Remote_Job?: string | boolean | null;
  Job_Type?: string | null;
  Job_Description?: string | null;
  Date_Opened?: string | null;
}

const TYPE: Record<string, string> = { "full time": "fulltime", "part time": "parttime", contract: "contract", temporary: "contract", freelance: "contract", internship: "internship" };

/** "04/24/2025" (the career site's US date format). shortcut: accounts set to DD/MM read wrong when the day is <= 12. */
function opened(s: string | null | undefined): Date | null {
  const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(s ?? "");
  if (!m) return null;
  const [mm, dd] = +m[1] > 12 ? [m[2], m[1]] : [m[1], m[2]];
  return new Date(Date.UTC(+m[3], +mm - 1, +dd));
}

export function mapZoho(z: ZohoJob, b: Board): RawJob {
  const remote = z.Remote_Job === true || z.Remote_Job === "Yes";
  const location = [z.City, z.State, z.Country].filter(Boolean).join(", ") || (remote ? "Remote" : "");
  const description = stripHtml(z.Job_Description);
  const detected = detectJobType(z.Posting_Title, description);
  const url = z.$url.replace(/\?source=.*$/, "");
  return {
    source: "zoho",
    externalId: `${b.slug}:${z.id}`,
    url,
    applyUrl: url,
    title: z.Posting_Title.trim(),
    company: b.name,
    companyDomain: b.domain,
    location,
    remote: remote || detectRemote(location, description),
    jobType: detected !== "unknown" ? detected : TYPE[(z.Job_Type ?? "").toLowerCase()] ?? "unknown",
    description,
    ats: "zoho",
    postedAt: opened(z.Date_Opened),
  };
}

// shortcut: zohorecruit.com and the "Careers" page only; add the .eu/.in hosts or custom page names when a board needs them.
export async function zohoBoard(slug: string): Promise<ZohoJob[]> {
  const url = `https://${encodeURIComponent(slug)}.zohorecruit.com/recruit/v2/public/Job_Openings?pagename=Careers&source=CareerSite`;
  return (await cached(`zoho:${slug}`, () => fetchJson<{ data?: ZohoJob[] }>(url))).data ?? [];
}

const fetchBoard = async (b: Board) => (await zohoBoard(b.slug)).map((z) => mapZoho(z, b));

export const zohoSource: JobSource = {
  id: "zoho",
  region: "ats",
  name: "Zoho Recruit",
  kind: "free, public career-site API",
  search: (q) => searchBoards("zoho", q, fetchBoard),
  latest: (page) => latestBoards("zoho", page, fetchBoard),
};
