import { parseHTML } from "linkedom";
import { cardToJob, extractJobs, type TabResult } from "./card-reader";
import { city, enc, outside, slug, sub, terms, where, type TabCfg } from "./tab-boards";
import type { JobSource, RawJob, Region, SourceQuery } from "./types";
import { cached, fetchText, matchesQuery } from "./util";

/**
 * Boards whose search pages are plain server-rendered HTML: fetched (server, or the extension with the user's IP),
 * then read by the same generic card reader the extension uses in tabs (card-reader.ts).
 * New board = one entry: its search URLs and the RegExp its job links match. Selectors only if the reader gets a field wrong.
 */

export interface HtmlBoard extends JobSource {
  html: { urls(q: SourceQuery): string[]; cfg: TabCfg };
}

/** Read one fetched page with the card reader. */
export function readHtml(html: string, url: string, cfg: TabCfg): TabResult {
  // linkedom has no innerText: a space between tags keeps "<h2>A</h2><span>B</span>" from reading as "AB".
  const { document } = parseHTML(html.replace(/></g, "> <"));
  return extractJobs(cfg, document as unknown as Document, url);
}

export function htmlBoard(b: {
  id: string;
  name: string;
  region: Region;
  kind?: string;
  /** Site drops foreign IPs (Pakistani govt portals): only the extension, on the user's own IP, can read it. */
  browserOnly?: boolean;
  urls(q: SourceQuery): string[];
  /** Newest-jobs listing URL for page n (1-based); null = no such page. Boards without one aren't crawled. */
  latest?(n: number): string | null;
  /** Titles that aren't jobs (a testing service's admissions and entry tests). */
  skip?: RegExp;
  cfg: TabCfg;
}): HtmlBoard {
  // shortcut: 2-minute cache, so a crawl and searches in the same minutes share pages; fresh enough for polling.
  const read = async (url: string, ttl?: number) => {
    const r = readHtml(await cached(`${b.id}:${url}`, () => fetchText(url), ttl), url, b.cfg);
    if (r.state === "challenge") throw new Error(`${b.name} showed a security check`);
    return r.jobs.filter((j) => !b.skip?.test(j.title)).map((j) => {
      const job = cardToJob(b.id, j);
      if (b.region === "remote") job.remote = true; // remote-only board: cards often omit "Remote"
      if (b.region === "pk" && !job.location) job.location = "Pakistan"; // national boards: nationwide or unstated
      return job;
    });
  };
  return {
    id: b.id,
    name: b.name,
    region: b.region,
    kind: b.kind ?? "logged-out search page",
    browserOnly: b.browserOnly,
    html: { urls: b.urls, cfg: b.cfg },
    async search(q) {
      const jobs: RawJob[] = [];
      for (const url of b.urls(q)) {
        if (q.deadline && Date.now() > q.deadline) break;
        for (const job of await read(url)) if (!jobs.some((x) => x.url === job.url)) jobs.push(job);
      }
      return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
    },
    latest: b.latest
      ? async (n) => {
          const url = b.latest!(n);
          return url ? read(url, 2 * 60_000) : [];
        }
      : undefined,
  };
}

/** Jobs.com.pk's archive for this month, page n (its home page doesn't paginate). */
const monthArchive = (n: number) => {
  const d = new Date();
  return `https://jobs.com.pk/${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${n > 1 ? `page/${n}/` : ""}`;
};

const PK_CITY = /^(lahore|karachi|islamabad|rawalpindi|faisalabad|peshawar|multan|quetta|sialkot|gujranwala|hyderabad)$/;

export const HTML_BOARDS: HtmlBoard[] = [
  htmlBoard({
    id: "mustakbil",
    name: "Mustakbil",
    region: "pk",
    kind: "logged-out listing pages (newest jobs; its keyword search is browser-only)",
    // Its keyword search renders in the browser only: read the newest national + city listings, our matcher filters.
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://www.mustakbil.com/jobs/pakistan", ...(PK_CITY.test(city(q)) ? [`https://www.mustakbil.com/jobs/pakistan/${city(q)}`] : [])]),
    latest: (n) => (n === 1 ? "https://www.mustakbil.com/jobs/pakistan" : null),
    cfg: { link: "mustakbil\\.com/jobs/job/\\d+", location: ".jc-byline__place" },
  }),
  htmlBoard({
    id: "jobz",
    name: "Jobz.pk",
    region: "pk",
    // Cloudflare challenges every server fetch (WARP too); a real browser passes.
    browserOnly: true,
    kind: "newspaper & online job ads, newest first",
    // Search is a POST form: read the newest ads (home + city page), our matcher filters.
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://www.jobz.pk/", ...(PK_CITY.test(city(q)) ? [`https://www.jobz.pk/jobs_in_${city(q)}/`] : [])]),
    latest: (n) => (n === 1 ? "https://www.jobz.pk/" : null),
    cfg: { link: "jobz\\.pk/.+_jobs-\\d+\\.html", company: ".cell2", location: ".cell_three a" },
  }),
  htmlBoard({
    id: "njp",
    name: "National Jobs Portal (Govt)",
    region: "pk",
    browserOnly: true,
    kind: "federal government jobs (njp.gov.pk)",
    urls: (q) => (outside(q, ["pk"]) ? [] : terms(q).map((k) => `https://njp.gov.pk/jobs/live?q=${enc(k)}`)),
    latest: (n) => `https://njp.gov.pk/jobs/live?page=${n}`,
    cfg: { link: "njp\\.gov\\.pk/jobs/\\d+", company: ".job-card-main > p" },
  }),
  htmlBoard({
    id: "punjabjobs",
    name: "Punjab Job Portal (Govt)",
    region: "pk",
    browserOnly: true,
    kind: "Punjab government jobs (jobs.punjab.gov.pk), all live jobs",
    // Its search is client-side: the jobs page lists every open post, our matcher filters.
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://jobs.punjab.gov.pk/new_recruit/jobs"]),
    latest: (n) => (n === 1 ? "https://jobs.punjab.gov.pk/new_recruit/jobs" : null),
    cfg: { link: "jobs\\.punjab\\.gov\\.pk/new_recruit/job_detail/", company: "td[data-label=Department]", location: "td[data-label=Province]" },
  }),
  htmlBoard({
    id: "iwork4sindh",
    name: "I Work 4 Sindh",
    region: "pk",
    kind: "Sindh government & private jobs, newest first",
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://www.iwork4sindh.com/jobs"]),
    // Cards show only the employer's logo (alt="logo").
    latest: (n) => `https://www.iwork4sindh.com/jobs?page=${n}`,
    cfg: { link: "iwork4sindh\\.com/job/", title: ".tw-text-lg", company: "img[alt]:not([alt=logo])", location: ".tw-location", companyFallback: "Employer on iWork4Sindh" },
  }),
  htmlBoard({
    id: "mansab",
    name: "Mansab",
    region: "pk",
    urls: (q) => (outside(q, ["pk"]) ? [] : terms(q).map((k) => `https://www.mansab.org/jobs/search?keyword=${enc(k)}`)),
    latest: (n) => (n === 1 ? "https://www.mansab.org/jobs" : `https://www.mansab.org/jobs/${(n - 1) * 20}`),
    cfg: { link: "mansab\\.org/job/", company: ".tr-title a > span", location: ".job-meta li:nth-child(2)" },
  }),
  htmlBoard({
    id: "ilmkidunya",
    name: "Ilmkidunya Jobs",
    region: "pk",
    kind: "government & newspaper job ads, newest first",
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://www.ilmkidunya.com/jobs/"]),
    latest: (n) => (n === 1 ? "https://www.ilmkidunya.com/jobs/" : null),
    cfg: { link: "ilmkidunya\\.com/jobs/[a-z0-9-]+-\\d+$", title: ".box-right p", company: ".box-left a" },
  }),
  htmlBoard({
    id: "pakjobsbank",
    name: "Pakistan Jobs Bank",
    region: "pk",
    kind: "newspaper job ads (Jang, Dawn, Express…), newest first",
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://www.pakistanjobsbank.com/"]),
    latest: (n) => (n === 1 ? "https://www.pakistanjobsbank.com/" : null),
    cfg: { link: "pakistanjobsbank\\.com/Jobs/\\d+/", company: "x-none", location: "strong + div", companyFromTitle: true },
  }),
  htmlBoard({
    id: "searchopal",
    name: "Search O Pal",
    region: "pk",
    kind: "newest jobs (its search runs in the browser)",
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://www.searchopal.com/jobs"]),
    latest: (n) => (n === 1 ? "https://www.searchopal.com/jobs" : null),
    cfg: { link: "searchopal\\.com/jobs/[a-z0-9-]+-\\d+$" },
  }),
  htmlBoard({
    id: "unjobnet",
    name: "UN Jobs Pakistan (UNjobnet)",
    region: "pk",
    kind: "UN, NGO & development-sector jobs in Pakistan",
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://www.unjobnet.org/countries/pakistan"]),
    latest: (n) => `https://www.unjobnet.org/countries/pakistan?page=${n}`,
    cfg: { link: "unjobnet\\.org/jobs/detail/", company: "a[href*='/organizations/']:not(:has(img))", location: "a[href*='/countries/Pakistan/']" },
  }),
  htmlBoard({
    id: "taraki",
    name: "Taraki Jobs",
    region: "pk",
    kind: "Pakistani ATS: Bykea, PostEx and other employers, newest first",
    // Its search runs in the browser: read the newest pages, our matcher filters.
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://jobs.taraki.co/jobs", "https://jobs.taraki.co/jobs?page=2"]),
    latest: (n) => `https://jobs.taraki.co/jobs${n > 1 ? `?page=${n}` : ""}`,
    cfg: { link: "jobs\\.taraki\\.co/jobs/[a-z0-9-]+", location: "h3 + p span" },
  }),
  htmlBoard({
    id: "pakpositions",
    name: "PakPositions",
    region: "pk",
    kind: "private-sector jobs, newest first (its search pages error, so our matcher filters)",
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://www.pakpositions.com/"]),
    latest: (n) => (n === 1 ? "https://www.pakpositions.com/" : null),
    cfg: { link: "pakpositions\\.com/jobs/[a-z0-9-]+-\\d+$", title: "a.jobtitle" },
  }),
  htmlBoard({
    id: "hiredpk",
    name: "Hired.pk",
    region: "pk",
    urls: (q) => (outside(q, ["pk"]) ? [] : terms(q).map((k) => `https://hired.pk/search?position=${enc(k)}&city=${enc(where(q).split(",")[0] ?? "")}`)),
    // Home = newest 20; deeper pages exist per city only.
    latest: (n) => (n === 1 ? "https://hired.pk/" : n <= 4 ? `https://hired.pk/jobs/${["lahore", "karachi", "islamabad"][n - 2]}` : null),
    cfg: { link: "hired\\.pk/job/[a-z0-9-]+\\.html", company: "p.meta", location: ".place" },
  }),
  htmlBoard({
    id: "jobscompk",
    name: "Jobs.com.pk",
    region: "pk",
    kind: "government & newspaper job ads, newest first",
    urls: (q) => (outside(q, ["pk"]) ? [] : [monthArchive(1)]),
    latest: monthArchive,
    cfg: { link: "jobs\\.com\\.pk/20\\d\\d/\\d+/[a-z0-9-]+/$", companyFromTitle: true },
  }),
  htmlBoard({
    id: "ots",
    name: "OTS (Open Testing Service)",
    region: "pk",
    kind: "federal recruitment drives (WAPDA, LESCO…) run through OTS",
    urls: (q) => (outside(q, ["pk"]) ? [] : terms(q).map((k) => `https://ots.org.pk/projects.php?status=running&q=${enc(k)}`)),
    latest: (n) => `https://ots.org.pk/projects.php?status=running${n > 1 ? `&page=${n}` : ""}`,
    cfg: { link: "project-view\\.php\\?pview=\\d+", title: "h3", companyFallback: "Open Testing Service (OTS)" },
  }),
  htmlBoard({
    id: "nts",
    name: "NTS (National Testing Service)",
    region: "pk",
    kind: "recruitment drives run through NTS",
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://www.nts.org.pk/new/projectsnew.php"]),
    latest: (n) => (n === 1 ? "https://www.nts.org.pk/new/projectsnew.php" : null),
    skip: /admission|\bNAT\b|aptitude test|entry test|scholarship|\bGAT\b/i,
    cfg: { link: "portal\\.nts\\.org\\.pk/Alldetail/", title: ".product-name", companyFallback: "National Testing Service (NTS)" },
  }),
  htmlBoard({
    id: "sts",
    name: "STS (Sindh Testing Service)",
    region: "pk",
    kind: "Sindh government recruitment drives",
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://sts.org.pk/all-projects-list.aspx"]),
    latest: (n) => (n === 1 ? "https://sts.org.pk/all-projects-list.aspx" : null),
    skip: /^click here$/i,
    cfg: { link: "project-details\\.aspx\\?id=\\d+", title: "td:nth-child(2)", companyFallback: "Sindh Testing Service (STS)" },
  }),
  htmlBoard({
    id: "reliefweb",
    name: "ReliefWeb Pakistan",
    region: "pk",
    // shortcut: its WAF 406s non-browser clients; the API (api.reliefweb.int v2) needs an approved appname. Switch once we have one.
    browserOnly: true,
    kind: "humanitarian & NGO jobs in Pakistan",
    urls: (q) => (outside(q, ["pk"]) ? [] : terms(q).map((k) => `https://reliefweb.int/jobs?advanced-search=%28C182%29&search=${enc(k)}`)),
    latest: (n) => `https://reliefweb.int/jobs?advanced-search=%28C182%29${n > 1 ? `&page=${n - 1}` : ""}`,
    cfg: { link: "reliefweb\\.int/job/\\d+/", company: ".rw-entity-meta__tag-value--source", location: ".rw-entity-country-slug" },
  }),
  htmlBoard({
    id: "trabajo",
    name: "Trabajo.org Pakistan",
    region: "pk",
    kind: "aggregator of Pakistani company sites and boards, newest first",
    urls: (q) => (outside(q, ["pk"]) ? [] : terms(q).map((k) => `https://pk.trabajo.org/jobs-${slug(k)}`)),
    latest: (n) => `https://pk.trabajo.org/jobs${n > 1 ? `?page=${n}` : ""}`,
    cfg: { link: "trabajo\\.org/job-\\d+-[0-9a-f]+" },
  }),
  htmlBoard({
    id: "jobomas",
    name: "Jobomas Pakistan",
    region: "pk",
    kind: "free classifieds job ads, newest first",
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://pk.jobomas.com/Trabajo-Pais-Pakistan"]),
    latest: (n) => `https://pk.jobomas.com/Trabajo-Pais-Pakistan${n > 1 ? `?pagina=${n}` : ""}`,
    // The share link (wa.me) embeds the job URL encoded, so the pattern needs the literal "jobomas.com/".
    cfg: { link: "jobomas\\.com/[a-z0-9_-]+_iid_\\d+$", title: "h3 a", company: "h3 + p", location: "dd" },
  }),
  htmlBoard({
    id: "jobsbazaar",
    name: "JobsBazaar.pk",
    region: "pk",
    kind: "government & newspaper job ads, newest first",
    urls: (q) => (outside(q, ["pk"]) ? [] : ["https://www.jobsbazaar.pk/"]),
    latest: (n) => (n === 1 ? "https://www.jobsbazaar.pk/" : null),
    cfg: { link: "jobsbazaar\\.pk/job/[a-z0-9-]+", company: ".jb-org", location: ".jb-org + span" },
  }),
  htmlBoard({
    id: "jobbank",
    name: "Job Bank Canada",
    region: "global",
    kind: "Government of Canada job board",
    urls: (q) => (sub(q.location) !== "ca" ? [] : terms(q).map((k) => `https://www.jobbank.gc.ca/jobsearch/jobsearch?searchstring=${enc(k)}&locationstring=${enc(where(q))}`)),
    cfg: { link: "jobbank\\.gc\\.ca/jobsearch/jobposting/\\d+", title: ".noctitle", location: "li.location" },
  }),
  htmlBoard({
    id: "jobgether",
    name: "Jobgether",
    region: "remote",
    browserOnly: true, // 403s server IPs
    urls: (q) => terms(q).map((k) => `https://jobgether.com/search-offers?keywords=${enc(k)}`),
    cfg: { link: "jobgether\\.com/offer/", company: "img[alt]" },
  }),
  htmlBoard({
    id: "4dayweek",
    name: "4 Day Week",
    region: "remote",
    kind: "4-day-week jobs, mostly remote",
    urls: (q) => terms(q).map((k) => `https://4dayweek.io/jobs?search=${enc(k)}`),
    cfg: { link: "4dayweek\\.io/job/" },
  }),
  htmlBoard({
    id: "euremote",
    name: "EU Remote Jobs",
    region: "remote",
    urls: (q) => terms(q).map((k) => `https://euremotejobs.com/jobs/?search_keywords=${enc(k)}`),
    cfg: { link: "euremotejobs\\.com/job/" },
  }),
];
