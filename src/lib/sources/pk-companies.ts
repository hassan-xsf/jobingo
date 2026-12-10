import * as cheerio from "cheerio";
import { pkOrRemote, toDate } from "./ats-common";
import { parseFeed } from "./feeds";
import { agoToDate } from "./remote-boards";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, fetchJson, fetchText, matchesQuery, pLimit, stripHtml } from "./util";

/**
 * Big Pakistani employers' own career sites, on ATSs the generic ATS sources don't cover: Oracle HCM, SAP
 * SuccessFactors (classic XML and career-site RSS), Workday, JazzHR, Hirestream, Pinpoint, Zoho Recruit, plus two
 * plain HTML pages. One reader per ATS; a company is one line in COMPANIES. Only Pakistan / remote jobs are kept.
 */

type Ats = "oracle" | "sfxml" | "sfrss" | "workday" | "jazzhr" | "hirestream" | "pinpoint" | "zoho" | "afiniti" | "mobilink";

export interface Company {
  name: string;
  domain: string;
  ats: Ats;
  /** ATS host (https://…), or the page for the HTML readers. */
  url: string;
  /** Oracle site number, SuccessFactors company id / RSS keywords, Workday site, JazzHR slug, Zoho page name. */
  site?: string;
  /** The board only lists Pakistan jobs, so a branch name or blank location still means Pakistan. */
  pkOnly?: boolean;
}

export const COMPANIES: Company[] = [
  { name: "Meezan Bank", domain: "meezanbank.com", ats: "oracle", url: "https://fa-ewvh-saasfaprod1.fa.ocs.oraclecloud.com", site: "CX_3002", pkOnly: true },
  { name: "UBL", domain: "ubldigital.com", ats: "oracle", url: "https://ublcloud-iaanbv.fa.ocs.oraclecloud.com", site: "UBL-Careers" },
  { name: "Systems Limited", domain: "systemsltd.com", ats: "sfxml", url: "https://career55.sapsf.eu", site: "systemvent" },
  { name: "Abacus Consulting", domain: "abacus-global.com", ats: "sfxml", url: "https://career10.successfactors.com", site: "abacuscons", pkOnly: true },
  { name: "Engro", domain: "engro.com", ats: "sfrss", url: "https://engrocorp.jobs.hr.cloud.sap", pkOnly: true },
  // Global board: the RSS keyword search narrows it to Pakistan postings.
  { name: "Nestlé Pakistan", domain: "nestle.pk", ats: "sfrss", url: "https://jobdetails.nestle.com", site: "Pakistan" },
  { name: "Unilever Pakistan", domain: "unilever.pk", ats: "workday", url: "https://unilever.wd3.myworkdayjobs.com", site: "Unilever_Experienced_Professionals" },
  { name: "GSK Pakistan", domain: "gsk.com", ats: "workday", url: "https://gsk.wd5.myworkdayjobs.com", site: "GSKCareers" },
  { name: "Abbott Pakistan", domain: "abbott.com", ats: "workday", url: "https://abbott.wd5.myworkdayjobs.com", site: "abbottcareers" },
  { name: "S&P Global", domain: "spglobal.com", ats: "workday", url: "https://spgi.wd5.myworkdayjobs.com", site: "SPGI_Careers" },
  { name: "A.F. Ferguson (PwC Pakistan)", domain: "pwc.com.pk", ats: "workday", url: "https://pwc.wd3.myworkdayjobs.com", site: "Global_Experienced_Careers" },
  { name: "Maersk", domain: "maersk.com", ats: "workday", url: "https://maersk.wd3.myworkdayjobs.com", site: "Maersk_Careers" },
  { name: "VentureDive", domain: "venturedive.com", ats: "jazzhr", url: "https://app.jazz.co", site: "venturedive" },
  { name: "10Pearls", domain: "10pearls.com", ats: "jazzhr", url: "https://app.jazz.co", site: "10pearls" },
  { name: "Arbisoft", domain: "arbisoft.com", ats: "hirestream", url: "https://arbisoft.hirestream.io" },
  { name: "Emumba", domain: "emumba.com", ats: "pinpoint", url: "https://emumba.pinpointhq.com" },
  { name: "Techlogix", domain: "techlogix.com", ats: "zoho", url: "https://techlogix.zohorecruit.com", site: "Careers" },
  { name: "Tkxel", domain: "tkxel.com", ats: "zoho", url: "https://tkxel.zohorecruit.com", site: "Careers" },
  { name: "Afiniti", domain: "afiniti.com", ats: "afiniti", url: "https://www.afiniti.com/jobs/" },
  { name: "Mobilink Microfinance Bank", domain: "mobilinkbank.com", ats: "mobilink", url: "https://careers.mobilinkbank.com/Careers", pkOnly: true },
];

const SOURCE = "pkcompanies";

/** Airport codes and "PK"/"Pak" → city / country names, so pkOrRemote recognises them; pkOnly boards get ", Pakistan". */
export function pkLocation(loc: string, c: Pick<Company, "pkOnly">): string {
  const parts = loc
    .replace(/\bLHR\b/g, "Lahore")
    .replace(/\bKHI\b/g, "Karachi")
    .replace(/\bISB\b/g, "Islamabad")
    .replace(/\b(PK|Pak|Pakis)\b\.?/g, "Pakistan")
    .replace(/\s+/g, " ")
    .trim()
    .split(/\s*,\s*/)
    .filter(Boolean);
  // "Islamabad, Pak" + province "Pakistan" → one Pakistan.
  const l = [...new Set(parts)].join(", ");
  return c.pkOnly && !/pakistan/i.test(l) ? (l ? `${l}, Pakistan` : "Pakistan") : l;
}

const job = (c: Company, j: { url: string; title: string; location: string; id?: string | number; description?: string; remote?: boolean; postedAt?: Date | null }): RawJob => {
  const location = pkLocation(j.location, c);
  const description = j.description ?? "";
  return {
    source: SOURCE,
    externalId: j.id !== undefined ? `${c.domain}:${j.id}` : j.url,
    url: j.url,
    applyUrl: j.url,
    title: j.title.replace(/\s+/g, " ").trim(),
    company: c.name,
    companyDomain: c.domain,
    location,
    remote: j.remote || detectRemote(location, description),
    jobType: detectJobType(j.title, description),
    description,
    ats: "other",
    postedAt: j.postedAt ?? null,
  };
};

// ── Readers: parse* are pure (tested in pk-companies.check.ts), READ fetches ──

interface OracleReq {
  Id: string;
  Title: string;
  PostedDate?: string;
  PrimaryLocation?: string;
  WorkplaceType?: string;
}
export const parseOracle = (c: Company, d: { items?: { requisitionList?: OracleReq[] }[] }): RawJob[] =>
  (d.items?.[0]?.requisitionList ?? []).map((r) =>
    job(c, { id: r.Id, url: `${c.url}/hcmUI/CandidateExperience/en/sites/${c.site}/job/${r.Id}`, title: r.Title, location: r.PrimaryLocation ?? "", remote: /remote/i.test(r.WorkplaceType ?? ""), postedAt: toDate(r.PostedDate) }),
  );

const tag = (body: string, name: string) => stripHtml(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`).exec(body)?.[1]?.replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, ""));
const blocks = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g"))].map((m) => m[1]);

/** Classic SuccessFactors career portal XML: location sits in custom fields labelled Country / City / Location. */
export const parseSfXml = (c: Company, xml: string): RawJob[] =>
  blocks(xml, "Job").map((b) => {
    const id = tag(b, "ReqId");
    const loc = [...b.matchAll(/<label>\s*(?:<!\[CDATA\[)?\s*(country|city|location)\b[\s\S]*?<value>([\s\S]*?)<\/value>/gi)]
      .map((m) => stripHtml(m[2].replace(/<!\[CDATA\[|\]\]>/g, "")).replace(/\|/g, ", "))
      .filter(Boolean)
      .reverse() // city before country
      .join(", ");
    return job(c, {
      id,
      url: `${c.url}/career?company=${c.site}&career_ns=job_listing&career_job_req_id=${id}`,
      title: tag(b, "JobTitle"),
      location: loc,
      description: tag(b, "Job-Description"),
      postedAt: toDate(tag(b, "Posted-Date")),
    });
  });

/** SuccessFactors career-site RSS: "Title (City, Region, PK, 54000)". */
export const parseSfRss = (c: Company, xml: string): RawJob[] =>
  parseFeed(xml).flatMap((i) => {
    const m = /^(.*)\(([^()]*)\)\s*$/.exec(i.title);
    if (!m || !i.link) return [];
    const url = i.link.replace(/\?.*$/, "");
    return [job(c, { id: /\/(\d+)\/?$/.exec(url)?.[1], url, title: m[1], location: m[2].replace(/,\s*\d{4,}\s*$/, ""), description: stripHtml(i.html), postedAt: i.date })];
  });

interface WorkdayPosting {
  title: string;
  externalPath: string;
  locationsText?: string;
  postedOn?: string;
  remoteType?: string;
}
/** "Posted Today" / "Posted Yesterday" / "Posted 3 Days Ago" ("30+ Days Ago" stays unknown). */
const wdDate = (s = "", now = Date.now()) => (/today/i.test(s) ? new Date(now) : /yesterday/i.test(s) ? new Date(now - 86_400_000) : agoToDate(s, now));
export const parseWorkday = (c: Company, postings: WorkdayPosting[], now = Date.now()): RawJob[] =>
  postings.map((p) =>
    job(c, { id: p.externalPath.split("_").pop(), url: `${c.url}/en-US/${c.site}${p.externalPath}`, title: p.title, location: p.locationsText ?? "", remote: /remote/i.test(p.remoteType ?? ""), postedAt: wdDate(p.postedOn, now) }),
  );

/** JazzHR XML export; the job id embeds its post time: job_20261117064212_… */
export const parseJazz = (c: Company, xml: string): RawJob[] =>
  blocks(xml, "job").map((b) => {
    const id = tag(b, "id");
    const t = /^job_(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)_/.exec(id);
    return job(c, {
      id,
      url: tag(b, "url"),
      title: tag(b, "title"),
      location: [tag(b, "city"), tag(b, "state"), tag(b, "country")].filter(Boolean).join(", "),
      description: tag(b, "description"),
      postedAt: t ? new Date(Date.UTC(+t[1], +t[2] - 1, +t[3], +t[4], +t[5], +t[6])) : null,
    });
  });

interface HirestreamJob {
  uuid: string;
  title: string;
  location?: string;
  is_remote?: boolean;
  modified?: string;
}
export const parseHirestream = (c: Company, results: HirestreamJob[]): RawJob[] =>
  results.map((r) => job(c, { id: r.uuid, url: `${c.url}/job/view-job/${r.uuid}`, title: r.title, location: r.location ?? "", remote: r.is_remote, postedAt: toDate(r.modified) }));

interface PinpointJob {
  id: string;
  title: string;
  url: string;
  description?: string;
  workplace_type?: string;
  location?: { name?: string; province?: string | null };
}
export const parsePinpoint = (c: Company, data: PinpointJob[]): RawJob[] =>
  data.map((p) =>
    job(c, {
      id: p.id,
      url: p.url,
      title: p.title,
      location: [p.location?.name, p.location?.province].filter(Boolean).join(", "),
      description: stripHtml(p.description),
      remote: p.workplace_type === "remote",
    }),
  );

interface ZohoJob {
  id: string;
  Posting_Title: string;
  $url: string;
  City?: string | null;
  State?: string | null;
  Country?: string | null;
  Remote_Job?: string | boolean | null;
}
export const parseZoho = (c: Company, data: ZohoJob[]): RawJob[] =>
  data.map((z) => {
    const remote = z.Remote_Job === true || z.Remote_Job === "Yes";
    const loc = [z.City, z.State, z.Country].filter(Boolean).join(", ");
    return job(c, { id: z.id, url: z.$url.replace(/\?source=.*$/, ""), title: z.Posting_Title, location: loc || (remote ? "Remote" : ""), remote });
  });

export const parseAfiniti = (c: Company, html: string): RawJob[] => {
  const $ = cheerio.load(html);
  return $(".job_row[data-location]")
    .toArray()
    .flatMap((el) => {
      const r = $(el);
      const href = r.find("a[href*='gni=']").attr("href");
      if (!href) return [];
      return [job(c, { id: /gni=([a-f0-9]+)/.exec(href)?.[1], url: new URL(href, c.url).href, title: r.find("h7").first().text(), location: r.attr("data-location") ?? "", postedAt: toDate(r.find("h8.date").first().text().trim()) })];
    });
};

export const parseMobilink = (c: Company, html: string): RawJob[] => {
  const $ = cheerio.load(html);
  return $(".job-profile-card")
    .toArray()
    .flatMap((el) => {
      const card = $(el);
      const href = card.find("a[href*='/JobDetails/']").attr("href");
      if (!href) return [];
      const posted = /Posted:\s*(\d{1,2} \w{3,9} \d{4})/.exec(card.find(".job-right-panel").text())?.[1];
      return [job(c, { id: /(\d+)\/?$/.exec(href)?.[1], url: new URL(href, c.url).href, title: card.find("h2").first().text(), location: card.find(".mdi-map-marker-outline").next("p").text(), postedAt: toDate(posted) })];
    });
};

const oracleUrl = (c: Company) => `${c.url}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList&finder=findReqs;siteNumber=${c.site},limit=200,sortBy=POSTING_DATES_DESC`;

async function readWorkday(c: Company): Promise<RawJob[]> {
  const tenant = new URL(c.url).hostname.split(".")[0];
  const all: WorkdayPosting[] = [];
  // Global boards: the search for "Pakistan" keeps it to a page or two; pkOrRemote then drops stray matches.
  for (let offset = 0; offset < 100; offset += 20) {
    const r = await fetchJson<{ total?: number; jobPostings?: WorkdayPosting[] }>(`${c.url}/wday/cxs/${tenant}/${c.site}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limit: 20, offset, searchText: "Pakistan", appliedFacets: {} }),
    });
    all.push(...(r.jobPostings ?? []));
    if (!r.jobPostings?.length || offset + 20 >= (r.total ?? 0)) break;
  }
  return parseWorkday(c, all);
}

async function readHirestream(c: Company): Promise<RawJob[]> {
  const all: HirestreamJob[] = [];
  let next: string | null = `${c.url}/api/v1/jobs/published-jobs/`;
  for (let i = 0; next && i < 5; i++) {
    const r: { next: string | null; results: HirestreamJob[] } = await fetchJson(next);
    all.push(...r.results);
    next = r.next;
  }
  return parseHirestream(c, all);
}

const READ: Record<Ats, (c: Company) => Promise<RawJob[]>> = {
  oracle: async (c) => parseOracle(c, await fetchJson(oracleUrl(c))),
  sfxml: async (c) => parseSfXml(c, await fetchText(`${c.url}/career?company=${c.site}&career_ns=job_listing_summary&resultType=XML`)),
  sfrss: async (c) => parseSfRss(c, await fetchText(`${c.url}/services/rss/job/?locale=en_US&keywords=${encodeURIComponent(c.site ?? "")}`)),
  workday: readWorkday,
  jazzhr: async (c) => parseJazz(c, await fetchText(`${c.url}/feeds/export/jobs/${c.site}`)),
  hirestream: readHirestream,
  pinpoint: async (c) => parsePinpoint(c, (await fetchJson<{ data: PinpointJob[] }>(`${c.url}/postings.json`)).data),
  zoho: async (c) => parseZoho(c, (await fetchJson<{ data?: ZohoJob[] }>(`${c.url}/recruit/v2/public/Job_Openings?pagename=${c.site}&source=CareerSite`)).data ?? []),
  afiniti: async (c) => parseAfiniti(c, await fetchText(c.url)),
  mobilink: async (c) => parseMobilink(c, await fetchText(c.url)),
};

/** Every company, 4 at a time; a failing site is skipped. Pakistan / remote jobs only. */
async function readAll(deadline = Date.now() + 90_000): Promise<RawJob[]> {
  const limit = pLimit(4);
  const lists = await Promise.all(
    COMPANIES.map((c) =>
      limit(async () => {
        if (Date.now() > deadline) return [];
        try {
          return await READ[c.ats](c);
        } catch (err) {
          console.warn(`[${SOURCE}] ${c.name}: ${err instanceof Error ? err.message : String(err)}`);
          return [];
        }
      }),
    ),
  );
  return lists.flat().filter((j) => j.title && j.url && pkOrRemote(j));
}

export const pkCompaniesSource: JobSource = {
  id: SOURCE,
  name: "Pakistani employers' career sites",
  region: "pk",
  kind: "own career sites of big Pakistani employers (banks, FMCG, software houses), Pakistan / remote jobs",
  async search(q) {
    const jobs = await cached(`${SOURCE}:all`, () => readAll(), 15 * 60_000);
    return jobs
      .filter((j) => matchesQuery(j, q))
      .sort((a, b) => (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0))
      .slice(0, q.limit);
  },
  latest: async (n) => (n === 1 ? readAll() : []),
};
