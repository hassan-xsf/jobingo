import * as cheerio from "cheerio";
import { terms } from "./tab-boards";
import type { JobSource, RawJob, SourceQuery } from "./types";
import { cached, detectJobType, fetchJson, fetchText, matchesQuery, stripHtml } from "./util";

/**
 * Remote-only boards, read through the pages they show to Pakistan-based job seekers: Remote Rocketship, RemoteYeah
 * and RemoteLeaf each have a "remote jobs open to Pakistan" page (worldwide + Asia + Pakistan); Get on Board's public
 * API (fully-remote jobs only); CryptoJobsList's remote listing. The board's job page is always `url`.
 */

const date = (s: string | number | null | undefined) => {
  const d = s == null || s === "" ? null : new Date(typeof s === "number" ? s * 1000 : s);
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
const remoteIn = (where: string[]) => {
  const w = where.map((x) => x.trim()).filter((x) => x && !/^(anywhere|remote|worldwide)$/i.test(x));
  return w.length ? `Remote (${w.join(", ")})` : "Remote";
};
const nextData = <T>(html: string): T | null => {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  return m ? (JSON.parse(m[1]).props?.pageProps as T) : null;
};
const TTL = 2 * 60_000; // a crawl and searches in the same minutes share pages

/** Source whose search is "newest page(s), filtered by our matcher" (none of these boards has a usable keyword search). */
function listing(s: Omit<JobSource, "search" | "region" | "latest"> & { latest(n: number): Promise<RawJob[]>; pages?: number }): JobSource {
  return {
    ...s,
    region: "remote",
    async search(q: SourceQuery) {
      const jobs: RawJob[] = [];
      for (let n = 1; n <= (s.pages ?? 1); n++) {
        if (q.deadline && Date.now() > q.deadline) break;
        const got = await s.latest(n);
        jobs.push(...got.filter((g) => !jobs.some((j) => j.url === g.url)));
        if (!got.length) break;
      }
      return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
    },
  };
}

// ── Remote Rocketship ───────────────────────────────────────────────────────

interface RocketJob {
  id: number;
  created_at?: string;
  roleTitle: string;
  twoLineJobDescriptionSummary?: string | null;
  url?: string;
  slug: string;
  employmentType?: string | null;
  location?: string | null;
  salaryRange?: { min?: number; max?: number; currency?: string } | null;
  techStack?: string[] | null;
  company?: { name?: string; slug?: string; homePageURL?: string | null };
}

export function parseRocketship(html: string): RawJob[] {
  const jobs = nextData<{ initialJobOpenings?: RocketJob[] }>(html)?.initialJobOpenings ?? [];
  return jobs
    .filter((j) => j.roleTitle && j.company?.name && j.company.slug && j.slug)
    .map((j) => {
      const url = `https://www.remoterocketship.com/company/${j.company!.slug}/jobs/${j.slug}/`;
      const description = [j.twoLineJobDescriptionSummary, j.techStack?.length ? `Skills: ${j.techStack.join(", ")}` : ""].filter(Boolean).join("\n\n");
      const s = j.salaryRange;
      return {
        source: "remoterocketship",
        externalId: String(j.id),
        url,
        applyUrl: j.url || url,
        title: j.roleTitle,
        company: j.company!.name!,
        location: remoteIn([j.location ?? ""]),
        remote: true,
        jobType: detectJobType(j.roleTitle, `${j.employmentType ?? ""} ${description}`),
        description,
        salary: s?.max ? `${s.currency ?? "USD"} ${s.min ?? ""}-${s.max}` : null,
        ats: "other",
        postedAt: date(j.created_at),
      };
    });
}

// Paid board: logged out, a page shows its 20 newest jobs and ignores ?page (later pages come from its /api, which
// robots.txt disallows). ~150 new Pakistan-eligible jobs a week, so polling page 1 every few minutes misses none.
export const remoteRocketshipSource = listing({
  id: "remoterocketship",
  name: "Remote Rocketship",
  kind: "remote jobs open to Pakistan (worldwide, Asia, PK), newest 20",
  async latest(n) {
    if (n > 1) return [];
    return parseRocketship(await cached("remoterocketship:pk", () => fetchText("https://www.remoterocketship.com/country/pakistan/"), TTL));
  },
});

// ── RemoteYeah ──────────────────────────────────────────────────────────────

export function parseRemoteYeah(html: string): RawJob[] {
  const $ = cheerio.load(html);
  return $("article.job-card")
    .toArray()
    .flatMap((el) => {
      const card = $(el);
      const url = card.find("a.job-card-title").attr("href") ?? "";
      const title = card.find(".job-card-title-text").text().trim();
      const company = card.find(".job-card-company").first().text().trim();
      if (!/^https:\/\/remoteyeah\.com\/jobs\//.test(url) || !title || !company) return [];
      // Location pills hold a flag emoji span, then the name.
      const where = card.find(".job-card-tag-location").toArray().map((x) => $(x).clone().children().remove().end().text().trim());
      const skills = card.find(".job-card-tag-skill").toArray().map((x) => $(x).text().trim());
      const description = skills.length ? `Skills: ${skills.join(", ")}` : "";
      return [
        {
          source: "remoteyeah",
          externalId: url,
          url,
          applyUrl: url,
          title,
          company,
          location: remoteIn(where),
          remote: true,
          jobType: detectJobType(title, description),
          description,
          ats: "other",
          postedAt: date(card.find("time").attr("datetime")),
        },
      ];
    });
}

// Shows its 25 newest (~2 days) and ignores ?page; keyword search is a POST form, so the crawl's page 1 is the index.
export const remoteYeahSource = listing({
  id: "remoteyeah",
  name: "RemoteYeah",
  kind: "remote tech jobs open to Pakistan, newest 25",
  async latest(n) {
    if (n > 1) return [];
    return parseRemoteYeah(await cached("remoteyeah:pk", () => fetchText("https://remoteyeah.com/remote-jobs-in-pakistan"), TTL));
  },
});

// ── RemoteLeaf ──────────────────────────────────────────────────────────────

const UNIT: Record<string, number> = { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 604_800_000, month: 2_592_000_000, year: 31_536_000_000 };
/** "1 day, 18 hours ago" → that moment. */
export function agoToDate(s: string, now = Date.now()): Date | null {
  const parts = [...s.matchAll(/(\d+)\s*(minute|hour|day|week|month|year)s?/gi)];
  return parts.length && /ago/i.test(s) ? new Date(now - parts.reduce((t, [, n, u]) => t + Number(n) * UNIT[u.toLowerCase()], 0)) : null;
}

export function parseRemoteLeaf(html: string, now = Date.now()): RawJob[] {
  const $ = cheerio.load(html);
  return $("#job-results h3 a[href^='/company/']")
    .toArray()
    .flatMap((a) => {
      const card = $(a).closest(".card-body");
      const url = `https://remoteleaf.com${$(a).attr("href")}`;
      const title = $(a).text().trim();
      const company = card.find("a[href^='/company/']").not(a).last().text().trim();
      if (!title || !company) return [];
      const where = card.find("a[href^='/jobs/in-']").toArray().map((x) => $(x).text().trim());
      const types = card.find("a[href^='/jobs/']").not("[href^='/jobs/in-']").toArray().map((x) => $(x).text().trim()).join(" ");
      const ago = card.find("span").toArray().map((x) => $(x).text().trim()).find((t) => /\bago$/.test(t));
      const description = card.find("p").first().text().trim();
      return [
        {
          source: "remoteleaf",
          externalId: url,
          url,
          applyUrl: card.find("a[href^='http']").attr("href") || url,
          title,
          company,
          location: remoteIn(where),
          remote: true,
          jobType: detectJobType(title, `${types} ${description}`),
          description,
          ats: "other",
          postedAt: ago ? agoToDate(ago, now) : null,
        },
      ];
    });
}

// Shows its 15 newest (~2 days) and ignores ?page: polling page 1 keeps up.
export const remoteLeafSource = listing({
  id: "remoteleaf",
  name: "RemoteLeaf",
  kind: "hand-screened remote jobs open to Pakistan, newest 15",
  async latest(n) {
    if (n > 1) return [];
    return parseRemoteLeaf(await cached("remoteleaf:pk", () => fetchText("https://remoteleaf.com/jobs/in-pakistan/"), TTL));
  },
});

// ── Get on Board (public API) ───────────────────────────────────────────────

interface GobJob {
  id: string;
  attributes: {
    title: string;
    description?: string;
    functions?: string;
    desirable?: string;
    remote_modality?: string;
    min_salary?: number | null;
    max_salary?: number | null;
    published_at?: number;
    modality?: { data?: { id?: number | string } };
    company?: { data?: { attributes?: { name?: string; web?: string } } };
  };
  links?: { public_url?: string };
}
const GOB_TYPE: Record<string, string> = { "1": "fulltime", "2": "parttime", "3": "contract", "4": "internship" };

export function mapGetOnBoard(jobs: GobJob[]): RawJob[] {
  // fully_remote = hire from anywhere; remote_local (same country) and hybrid/on-site are Latin-America-only.
  return jobs
    .filter((j) => j.attributes.remote_modality === "fully_remote" && j.links?.public_url && j.attributes.company?.data?.attributes?.name)
    .map((j) => {
      const a = j.attributes;
      const description = stripHtml([a.functions, a.description, a.desirable].filter(Boolean).join("<br>"));
      const t = GOB_TYPE[String(a.modality?.data?.id)];
      return {
        source: "getonbrd",
        externalId: j.id,
        url: j.links!.public_url!,
        applyUrl: j.links!.public_url!,
        title: a.title,
        company: a.company!.data!.attributes!.name!,
        location: "Remote",
        remote: true,
        jobType: t ?? detectJobType(a.title, description),
        description,
        salary: a.max_salary ? `USD ${a.min_salary ?? ""}-${a.max_salary}/month` : null,
        ats: "other",
        postedAt: date(a.published_at),
      };
    });
}

const gob = (path: string, ttl?: number) => {
  const url = `https://www.getonbrd.com/api/v0/${path}${path.includes("?") ? "&" : "?"}per_page=100&expand=${encodeURIComponent('["company"]')}`;
  return cached(`getonbrd:${url}`, () => fetchJson<{ data: GobJob[]; meta?: { total_pages?: number } }>(url), ttl);
};
let gobCategories: string[] = [];

export const getOnBoardSource: JobSource = {
  id: "getonbrd",
  name: "Get on Board",
  region: "remote",
  kind: "free public API, fully-remote jobs (Latin American tech board)",
  async search(q) {
    const jobs: RawJob[] = [];
    for (const term of terms(q).length ? terms(q) : ["developer"]) {
      if (q.deadline && Date.now() > q.deadline) break;
      jobs.push(...mapGetOnBoard((await gob(`search/jobs?query=${encodeURIComponent(term)}`)).data ?? []).filter((g) => !jobs.some((j) => j.url === g.url)));
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
  // No all-jobs feed: page n = page n of every category (~18 requests); [] once no category has that page.
  async latest(n) {
    if (!gobCategories.length) gobCategories = (await fetchJson<{ data: { id: string }[] }>("https://www.getonbrd.com/api/v0/categories")).data.map((c) => c.id);
    const pages = await Promise.all(gobCategories.map((c) => gob(`categories/${c}/jobs?page=${n}`, 15 * 60_000).catch(() => ({ data: [] as GobJob[] }))));
    const all = mapGetOnBoard(pages.flatMap((p) => p.data ?? []));
    return all.filter((j, i) => all.findIndex((x) => x.url === j.url) === i);
  },
};

// ── CryptoJobsList ──────────────────────────────────────────────────────────

interface CjlJob {
  jobTitle: string;
  companyName?: string;
  jobLocation?: string | null;
  seoSlug: string;
  publishedAt?: string;
  tags?: string[];
  remote?: boolean;
  estimatedSalary?: { currency?: string; value?: { minValue?: number; maxValue?: number; unitText?: string } } | null;
}

export function parseCryptoJobsList(html: string): RawJob[] {
  const jobs = nextData<{ jobs?: CjlJob[] }>(html)?.jobs ?? [];
  return jobs
    .filter((j) => j.jobTitle && j.companyName && j.seoSlug)
    .map((j) => {
      const url = `https://cryptojobslist.com/jobs/${j.seoSlug}`;
      const description = j.tags?.length ? `Tags: ${j.tags.join(", ")}` : "";
      const v = j.estimatedSalary?.value;
      // "Remote - USA", "Krakow, Poland or remote": keep the board's text so region limits stay visible.
      const loc = j.jobLocation?.trim();
      return {
        source: "cryptojobslist",
        externalId: j.seoSlug,
        url,
        applyUrl: url,
        title: j.jobTitle.trim(),
        company: j.companyName!.trim(),
        location: !loc ? "Remote" : /remote/i.test(loc) ? loc : `Remote (${loc})`,
        remote: true,
        jobType: detectJobType(j.jobTitle, description),
        description,
        salary: v?.maxValue ? `${j.estimatedSalary?.currency ?? "USD"} ${v.minValue ?? ""}-${v.maxValue}${v.unitText ? `/${v.unitText.toLowerCase()}` : ""}` : null,
        ats: "other",
        postedAt: date(j.publishedAt),
      };
    });
}

export const cryptoJobsListSource = listing({
  id: "cryptojobslist",
  name: "CryptoJobsList",
  kind: "remote web3 / crypto jobs",
  // Cloudflare 403s Node's fetch (curl and browsers pass), from the VM and through WARP alike.
  browserOnly: true,
  pages: 3,
  async latest(n) {
    const url = `https://cryptojobslist.com/remote${n > 1 ? `?page=${n}` : ""}`;
    return parseCryptoJobsList(await cached(`cryptojobslist:${url}`, () => fetchText(url), TTL));
  },
});

export const REMOTE_BOARDS: JobSource[] = [remoteRocketshipSource, remoteYeahSource, remoteLeafSource, getOnBoardSource, cryptoJobsListSource];
