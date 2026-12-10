import * as cheerio from "cheerio";
import { enc, outside, slug, terms } from "./tab-boards";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, fetchJson, fetchText, HttpError, matchesQuery, stripHtml } from "./util";

/** More Pakistani boards that need their own parser: a WordPress JSON API, data-attribute cards, a PSC post list. */

const date = (s: string | undefined) => {
  const d = s ? new Date(s) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
const PK_CITY = /\b(lahore|karachi|islamabad|rawalpindi|faisalabad|peshawar|multan|quetta|sialkot|gujranwala|hyderabad|jhelum|bahawalpur|sargodha|abbottabad|sukkur|gilgit|muzaffarabad|mardan|swat)\b/i;

// ── JobsAlert.pk (WordPress REST API) ───────────────────────────────────────

interface WpPost {
  id: number;
  date?: string;
  link: string;
  title?: { rendered?: string };
  excerpt?: { rendered?: string };
}

/** Newspaper-ad posts: one post = one employer's ad; the employer is in the title ("Join NBP Jobs 2026 …"). */
export function parseWpPosts(source: string, posts: WpPost[]): RawJob[] {
  return posts
    .map((p) => {
      const title = stripHtml(p.title?.rendered).replace(/\s+/g, " ");
      const description = stripHtml(p.excerpt?.rendered);
      const company =
        /\bjobs?\s+(?:in|at)\s+(.+?)\s+(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+)?20\d\d\b/i.exec(title)?.[1] ?? /^(?:join\s+)?(.+?)\s+(?:jobs|vacancies|careers|recruitments?|internships?)\b/i.exec(title)?.[1] ?? title;
      const location = PK_CITY.exec(title)?.[1] ?? "Pakistan";
      return {
        source,
        externalId: String(p.id),
        url: p.link,
        applyUrl: p.link,
        title,
        company,
        location,
        remote: detectRemote(location, description),
        jobType: detectJobType(title, description),
        description,
        ats: "other",
        postedAt: date(p.date),
      };
    })
    .filter((j) => j.title && j.url);
}

const wpUrl = (host: string, extra: string) => `https://${host}/wp-json/wp/v2/posts?_fields=id,date,link,title,excerpt&${extra}`;

export const jobsalertSource: JobSource = {
  id: "jobsalert",
  name: "JobsAlert.pk",
  region: "pk",
  kind: "government & newspaper job ads, newest first",
  async search(q) {
    if (outside(q, ["pk"])) return [];
    const jobs: RawJob[] = [];
    for (const k of terms(q)) {
      if (q.deadline && Date.now() > q.deadline) break;
      const url = wpUrl("jobsalert.pk", `per_page=50&search=${enc(k)}`);
      for (const j of parseWpPosts("jobsalert", await cached(`jobsalert:${url}`, () => fetchJson<WpPost[]>(url)))) if (!jobs.some((x) => x.url === j.url)) jobs.push(j);
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
  async latest(n) {
    // WordPress answers 400 past the last page.
    const posts = await fetchJson<WpPost[]>(wpUrl("jobsalert.pk", `per_page=50&page=${n}`)).catch((e) => {
      if (e instanceof HttpError && e.status === 400) return [];
      throw e;
    });
    return parseWpPosts("jobsalert", posts);
  },
};

// ── beBee Pakistan (bebee.com/pk) ───────────────────────────────────────────

/** Its cards carry the job as data-voice-* attributes; the company is shown nowhere else. */
export function parseBebee(html: string): RawJob[] {
  const $ = cheerio.load(html);
  return $('article[data-voice-job="card"]')
    .toArray()
    .map((el) => {
      const a = $(el);
      const title = a.attr("data-voice-title")?.trim() ?? "";
      const location = a.attr("data-voice-location")?.trim() ?? "";
      const description = a.find("p").last().text().replace(/\s+/g, " ").trim();
      const url = new URL(a.attr("data-voice-url") ?? "", "https://bebee.com").href;
      return {
        source: "bebee",
        externalId: a.attr("data-voice-id") ?? url,
        url,
        applyUrl: url,
        title,
        company: a.attr("data-voice-company")?.trim() ?? "",
        location: location || "Pakistan",
        remote: detectRemote(location, `${title} ${description}`),
        jobType: detectJobType(title, description),
        description,
        ats: "other",
        postedAt: date(a.find("time").attr("datetime")),
      };
    })
    .filter((j) => j.title && j.company && isJob(j.url));
}
const isJob = (url: string) => /bebee\.com\/pk\/jobs\/[^/?#]+--/.test(url);

const bebeePage = (url: string, ttl?: number) => cached(`bebee:${url}`, async () => parseBebee(await fetchText(url)), ttl);

export const bebeeSource: JobSource = {
  id: "bebee",
  name: "beBee Pakistan",
  region: "pk",
  kind: "aggregator of Pakistani company career pages and ATSs, newest first",
  async search(q) {
    if (outside(q, ["pk"])) return [];
    const jobs: RawJob[] = [];
    for (const k of terms(q)) {
      if (q.deadline && Date.now() > q.deadline) break;
      for (const j of await bebeePage(`https://bebee.com/pk/jobs?q=${enc(k)}`)) if (!jobs.some((x) => x.url === j.url)) jobs.push(j);
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
  latest: (n) => bebeePage(`https://bebee.com/pk/jobs${n > 1 ? `?page=${n}` : ""}`, 2 * 60_000),
};

// ── BPSC (Balochistan Public Service Commission) ────────────────────────────

const BPSC = "https://bpsc.gob.pk/BPSC/pages?jobs";

/** Each consolidated advertisement lists department rows, each followed by its posts; posts have no pages of their own. */
export function parseBpsc(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  $(".section-title").each((_, s) => {
    const ad = $(s).find("h2").text().replace(/\s+/g, " ").trim();
    if (!/advertisement/i.test(ad)) return;
    const posted = date(/\d{4}-\d\d-\d\d/.exec($(s).find("h4").text())?.[0]);
    let dept = "";
    $(s)
      .nextAll(".table-responsive")
      .first()
      .find("tr")
      .each((_, tr) => {
        const b = $(tr).find("b").text().replace(/\s+/g, " ").trim();
        if (b) dept = b;
        $(tr)
          .find("li")
          .each((_, li) => {
            const title = $(li).text().replace(/\s+/g, " ").trim();
            if (!title) return;
            // No per-post page: the fragment keeps each post a distinct job.
            const url = `${BPSC}#${slug(`${ad} ${dept} ${title}`)}`;
            jobs.push({
              source: "bpsc",
              externalId: url,
              url,
              applyUrl: "https://bpsc.gob.pk/BPSC/pages?jobs",
              title,
              company: dept ? `${dept}, Govt. of Balochistan` : "Balochistan Public Service Commission",
              location: "Balochistan, Pakistan",
              remote: false,
              jobType: "fulltime",
              description: `${ad}. ${dept}. Apply through the Balochistan Public Service Commission (BPSC).`,
              ats: "other",
              postedAt: posted,
            });
          });
      });
  });
  return jobs.filter((j, i) => jobs.findIndex((x) => x.url === j.url) === i);
}

const bpscJobs = (ttl?: number) => cached(`bpsc:${BPSC}`, async () => parseBpsc(await fetchText(BPSC)), ttl);

export const bpscSource: JobSource = {
  id: "bpsc",
  name: "BPSC (Balochistan Public Service Commission)",
  region: "pk",
  kind: "Balochistan government posts, current advertisements",
  async search(q) {
    if (outside(q, ["pk"])) return [];
    return (await bpscJobs()).filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
  latest: async (n) => (n === 1 ? bpscJobs(2 * 60_000) : []),
};

export const PK_MORE: JobSource[] = [jobsalertSource, bebeeSource, bpscSource];
