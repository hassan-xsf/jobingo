import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { webSearch } from "@/lib/search";
import { ashbyBoard, mapAshby } from "./ashby";
import { bambooJob } from "./bamboohr";
import { greenhouseJob } from "./greenhouse";
import { leverJob } from "./lever";
import { mapSmartRecruiters } from "./smartrecruiters";
import { breezyBoard, mapBreezy } from "./breezy";
import { mapRecruitee, recruiteeBoard } from "./recruitee";
import type { SeedCompany } from "./seed-companies";
import type { JobSource, RawJob } from "./types";
import { cached, fetchJson, matchesQuery, pLimit, slugToName } from "./util";
import { mapWorkable } from "./workable";
import { workdayJob } from "./workday";
import { mapZoho, zohoBoard } from "./zoho";
import { parseTeamtailor, teamtailorBoard } from "./teamtailor";

export interface AtsRef {
  ats: SeedCompany["ats"];
  slug: string;
  jobId: string | null;
}

const RESERVED = new Set(["embed", "api", "j", "jobs", "v1", "careers", "search", "www", "app", "help", "support", "marketing", "docs", "status", "documentation", "learn", "community"]);

/** Posting / board URL → which ATS, board slug, posting id. Null for anything else. */
export function parseAtsUrl(raw: string): AtsRef | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const ok = (ats: AtsRef["ats"], slug: string | undefined, jobId: string | null | undefined): AtsRef | null =>
    slug && !RESERVED.has(slug.toLowerCase()) && /^[\w.-]+$/.test(slug) ? { ats, slug, jobId: jobId || null } : null;

  if (/(^|\.)greenhouse\.io$/.test(host)) {
    // boards.greenhouse.io/embed/job_app?for=slug&token=123
    if (parts[0] === "embed") return ok("greenhouse", u.searchParams.get("for") ?? undefined, u.searchParams.get("token"));
    const id = parts[1] === "jobs" && /^\d+$/.test(parts[2] ?? "") ? parts[2] : null;
    return ok("greenhouse", parts[0], id);
  }
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    return ok("lever", parts[0], /^[0-9a-f-]{36}$/i.test(parts[1] ?? "") ? parts[1] : null);
  }
  if (host === "jobs.ashbyhq.com") return ok("ashby", parts[0], /^[0-9a-f-]{36}$/i.test(parts[1] ?? "") ? parts[1] : null);
  if (host === "apply.workable.com") return ok("workable", parts[0], parts[1] === "j" ? parts[2] : null);
  if (host === "jobs.smartrecruiters.com" || host === "careers.smartrecruiters.com") {
    return ok("smartrecruiters", parts[0], /^\d+/.exec(parts[1] ?? "")?.[0]);
  }
  // {tenant}.wd5.myworkdayjobs.com/[en-US/]{site}/job/{place}/{title}_{id}: slug "{tenant}.wd5/{site}", jobId the "job/…" path.
  const wd = /^([\w-]+)\.(wd\d+)\.myworkdayjobs\.com$/.exec(host);
  if (wd) {
    const [siteName, ...rest] = /^[a-z]{2}(-[A-Z]{2})?$/.test(parts[0] ?? "") ? parts.slice(1) : parts;
    if (!siteName || siteName === "wday" || !/^[\w.-]+$/.test(siteName)) return null;
    return { ats: "workday", slug: `${wd[1]}.${wd[2]}/${siteName}`, jobId: rest[0] === "job" && rest.length > 1 ? rest.join("/") : null };
  }
  // {slug}.breezy.hr/p/{id}-{title}, {slug}.recruitee.com/o/{offer-slug}, {slug}.bamboohr.com/careers/{id},
  // {slug}.zohorecruit.com/jobs/Careers/{id}/{title}, {slug}[.na].teamtailor.com/jobs/{id}-{title}
  const sub = /^([\w-]+)\.(breezy\.hr|recruitee\.com|bamboohr\.com|zohorecruit\.com|(?:na\.)?teamtailor\.com)$/.exec(host);
  if (sub?.[2] === "breezy.hr") return ok("breezy", sub[1], parts[0] === "p" ? /^[0-9a-f]+/.exec(parts[1] ?? "")?.[0] : null);
  if (sub?.[2] === "recruitee.com") return ok("recruitee", sub[1], parts[0] === "o" ? parts[1] : null);
  if (sub?.[2] === "bamboohr.com") return ok("bamboohr", sub[1], parts[0] === "careers" ? /^\d+$/.exec(parts[1] ?? "")?.[0] : null);
  if (sub?.[2] === "zohorecruit.com") return ok("zoho", sub[1], parts[0] === "jobs" ? /^\d+$/.exec(parts[2] ?? "")?.[0] : null);
  if (sub) return ok("teamtailor", sub[2].startsWith("na.") ? `${sub[1]}.na` : sub[1], parts[0] === "jobs" ? /^\d+/.exec(parts[1] ?? "")?.[0] : null);
  return null;
}

/**
 * Add every ATS board seen in these URLs to `companies` (if not there yet), so the per-ATS sources start polling
 * the board. Returns how many boards were new.
 */
export async function learnCompaniesFromUrls(urls: string[], names: Map<string, string> = new Map()): Promise<number> {
  const refs = new Map<string, AtsRef>();
  for (const url of urls) {
    const r = parseAtsUrl(url);
    if (r) refs.set(`${r.ats}:${r.slug.toLowerCase()}`, r);
  }
  let added = 0;
  for (const [key, r] of refs) {
    const [existing] = await db
      .select({ id: schema.companies.id })
      .from(schema.companies)
      .where(and(eq(schema.companies.ats, r.ats), eq(schema.companies.atsSlug, r.slug)));
    if (existing) continue;
    await db.insert(schema.companies).values({ name: names.get(key) ?? slugToName(r.slug), ats: r.ats, atsSlug: r.slug });
    added++;
  }
  return added;
}

export const SITES: Record<AtsRef["ats"], string> = {
  greenhouse: "(site:boards.greenhouse.io OR site:job-boards.greenhouse.io)",
  lever: "site:jobs.lever.co",
  ashby: "site:jobs.ashbyhq.com",
  workable: "site:apply.workable.com",
  smartrecruiters: "site:jobs.smartrecruiters.com",
  breezy: "site:breezy.hr",
  recruitee: "site:recruitee.com",
  workday: "site:myworkdayjobs.com",
  bamboohr: "site:bamboohr.com",
  teamtailor: "site:teamtailor.com",
  zoho: "site:zohorecruit.com",
};

async function fetchPosting(r: AtsRef): Promise<RawJob | null> {
  const id = r.jobId!;
  const board = { slug: r.slug, name: slugToName(r.slug), domain: null };
  switch (r.ats) {
    case "greenhouse":
      return cached(`gh:${r.slug}:${id}`, () => greenhouseJob(r.slug, id));
    case "lever":
      return cached(`lever:${r.slug}:${id}`, () => leverJob(r.slug, id));
    case "ashby": {
      const j = (await ashbyBoard(r.slug)).find((x) => x.id === id);
      return j ? mapAshby(j, board) : null;
    }
    case "workable": {
      const data = await cached(`workable:${r.slug}`, () =>
        fetchJson<{ name?: string; jobs: Parameters<typeof mapWorkable>[0][] }>(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(r.slug)}?details=true`),
      );
      const j = data.jobs.find((x) => x.shortcode.toLowerCase() === id.toLowerCase());
      return j ? mapWorkable(j, { ...board, name: data.name || board.name }) : null;
    }
    case "smartrecruiters": {
      const d = await cached(`sr:${r.slug}:${id}`, () =>
        fetchJson<Parameters<typeof mapSmartRecruiters>[0]>(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(r.slug)}/postings/${id}`),
      );
      return mapSmartRecruiters(d, board);
    }
    case "breezy": {
      const j = (await breezyBoard(r.slug)).find((x) => x.id === id);
      return j ? mapBreezy(j, board) : null;
    }
    case "recruitee": {
      const o = (await recruiteeBoard(r.slug)).find((x) => x.slug === id);
      return o ? mapRecruitee(o, board) : null;
    }
    case "workday":
      return workdayJob(board, `/${id}`);
    case "bamboohr":
      return bambooJob(board, id);
    case "teamtailor":
      return parseTeamtailor(await teamtailorBoard(r.slug), board).find((j) => j.externalId === `${r.slug}:${id}`) ?? null;
    case "zoho": {
      const z = (await zohoBoard(r.slug)).find((x) => x.id === id);
      return z ? mapZoho(z, board) : null;
    }
  }
}

/**
 * Finds postings on ATS boards through free web search (SearXNG, then DuckDuckGo), then reads each posting from the
 * ATS's own API so the job has a full description. Every board it sees is learned into `companies`.
 */
export const atsSearchSource: JobSource = {
  id: "ats-search",
  region: "ats",
  name: "ATS web search",
  kind: "free SearXNG, any company on Greenhouse/Lever/Ashby",
  serverOnly: true,
  async search(q) {
    const groups = q.keywords.split(",").map((g) => g.trim()).filter(Boolean).slice(0, 2);
    const where = q.remoteOnly ? "remote" : q.location.trim();
    const queries = (groups.length ? groups : ["jobs"]).flatMap((g) =>
      (Object.keys(SITES) as AtsRef["ats"][]).map((ats) => `${SITES[ats]} "${g}"${where ? ` ${where}` : ""}`),
    );
    const urls: string[] = [];
    const errors: string[] = [];
    for (const query of queries) {
      for (const page of [0, 1]) {
        try {
          const results = await webSearch(query, { userId: q.userId, page });
          urls.push(...results.map((r) => r.url));
          if (results.length < 8) break;
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
          break;
        }
      }
    }
    if (!urls.length && errors.length) throw new Error(errors[0]);

    const refs = new Map<string, AtsRef>();
    for (const url of urls) {
      const r = parseAtsUrl(url);
      if (r?.jobId) refs.set(`${r.ats}:${r.slug.toLowerCase()}:${r.jobId.toLowerCase()}`, r);
    }
    const limit = pLimit(4);
    const jobs = (
      await Promise.all(
        [...refs.values()].slice(0, Math.max(q.limit * 2, 20)).map((r) =>
          limit(async () => {
            try {
              return await fetchPosting(r);
            } catch {
              return null; // closed posting or board gone
            }
          }),
        ),
      )
    ).filter((j): j is RawJob => !!j);

    const names = new Map<string, string>();
    for (const j of jobs) {
      const r = parseAtsUrl(j.applyUrl ?? j.url) ?? parseAtsUrl(j.url);
      if (r && j.company && j.company !== slugToName(r.slug)) names.set(`${r.ats}:${r.slug.toLowerCase()}`, j.company);
    }
    await learnCompaniesFromUrls(urls, names);

    return jobs
      .map((j) => ({ ...j, source: "ats-search" }))
      .filter((j) => matchesQuery({ title: j.title, description: j.description, location: j.location, remote: j.remote, jobType: j.jobType, postedAt: j.postedAt }, q))
      .slice(0, q.limit);
  },
};
