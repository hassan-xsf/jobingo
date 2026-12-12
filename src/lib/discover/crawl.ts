import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { MAX_AGE_DAYS } from "@/lib/pipeline/closed";
import { eachLimit, type JobDef } from "@/lib/pipeline/run-job";
import { SOURCES } from "@/lib/sources";
import { linkUserJobs, upsertJobs } from "@/lib/sources/store";
import { matchesQuery } from "@/lib/sources/util";
import { scoreNewJobs, serverMay } from "./index";

/** Pages per board per run. Paging stops at the first page with nothing new, so this only bites on the first run. */
const MAX_PAGES = 30;
/** Boards that ban fast (Rozee 403s a busy IP): polled less often, fewer pages. */
const GENTLE: Record<string, { everyMin: number; pages: number }> = {
  rozee: { everyMin: 30, pages: 2 }, // bans bursts: every 403 is an hour off
  linkedin: { everyMin: 10, pages: 20 },
  remotive: { everyMin: 360, pages: 1 }, // its terms: at most ~4 calls a day
  jobicy: { everyMin: 60, pages: 1 },
  remoteok: { everyMin: 30, pages: 1 },
  himalayas: { everyMin: 15, pages: 10 },
  pkcompanies: { everyMin: 60, pages: 1 },
};
const BACKOFF_MS = 60 * 60_000;
export const tooOld = (postedAt: Date | null | undefined, now = Date.now()) => !!postedAt && now - postedAt.getTime() > MAX_AGE_DAYS * 86_400_000;

// shortcut: in-memory, so a worker restart forgets backoffs; fine for one worker, move to the DB with several.
const lastCrawl = new Map<string, number>();
const pausedUntil = new Map<string, number>();

/** Due to poll now: not paused after a block, and its interval has passed. */
export function crawlDue(id: string, now = Date.now()): boolean {
  if ((pausedUntil.get(id) ?? 0) > now) return false;
  const every = (GENTLE[id]?.everyMin ?? 0) * 60_000;
  return !every || now - (lastCrawl.get(id) ?? 0) >= every - 30_000;
}

/**
 * Poll every board's newest-jobs listing (no query) and store everything: Jobingo's own index of the market.
 * New jobs go straight to every matching active search of every user, so a job reaches users minutes after it's
 * posted, without anyone running a search.
 */
export async function crawl(): Promise<{ boards: number; fresh: number; bySource: Record<string, number>; failed: Record<string, string>; linked: number }> {
  const boards = SOURCES.filter((s) => s.latest && serverMay(s) && crawlDue(s.id));
  const bySource: Record<string, number> = {};
  const failed: Record<string, string> = {};
  const newIds: number[] = [];
  await eachLimit(boards, async (s) => {
    lastCrawl.set(s.id, Date.now());
    try {
      for (let n = 1; n <= (GENTLE[s.id]?.pages ?? MAX_PAGES); n++) {
        const listed = await s.latest!(n);
        // An empty newest page is a block page or a changed layout, never "no jobs today": show it in the run.
        // ATS sources read a rotating slice of boards, filtered to Pakistan/remote: an empty slice is normal.
        if (!listed.length && n === 1 && s.region !== "ats") failed[s.id] = "newest page read 0 jobs (blocked, or the page layout changed)";
        if (!listed.length) break;
        // Some feeds list their whole history (VueJobs: a third is over 45 days old): those would only be stored to be closed.
        const jobs = listed.filter((j) => !tooOld(j.postedAt));
        const fresh = jobs.length ? (await upsertJobs(jobs)).filter((r) => r.isNew) : [];
        bySource[s.id] = (bySource[s.id] ?? 0) + fresh.length;
        newIds.push(...fresh.map((r) => r.id));
        if (!fresh.length) break; // caught up with last run
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Blocked or rate-limited: leave the board alone for an hour instead of hammering it into a long ban.
      if (/HTTP (403|429)|security check/.test(msg)) pausedUntil.set(s.id, Date.now() + BACKOFF_MS);
      failed[s.id] = msg.slice(0, 160);
    }
  });
  return { boards: boards.length, fresh: newIds.length, bySource, failed, linked: await matchNewJobs(newIds) };
}

/** Link freshly stored jobs to every active search they match, then score them for that user. Returns links made. */
export async function matchNewJobs(jobIds: number[]): Promise<number> {
  if (!jobIds.length) return 0;
  const j = schema.jobs;
  const jobs = await db
    .select({ id: j.id, source: j.source, title: j.title, description: sql<string>`left(${j.description}, 3000)`, location: j.location, remote: j.remote, jobType: j.jobType, postedAt: j.postedAt })
    .from(j)
    .where(and(inArray(j.id, jobIds), sql`${j.fingerprint} not like '%#u%'`));
  const searches = await db.select().from(schema.searches).where(eq(schema.searches.active, true));
  let linked = 0;
  for (const search of searches) {
    const hit = jobs.filter((x) => (!search.sources.length || search.sources.includes(x.source)) && matchesQuery(x, search)).map((x) => x.id);
    if (!hit.length) continue;
    const fresh = await linkUserJobs(search.userId, search.id, hit);
    if (fresh.length) await scoreNewJobs(search.userId, search, fresh).catch(() => 0); // scoring is best-effort; the link is what matters
    linked += fresh.length;
  }
  return linked;
}

export const crawlJob: JobDef = {
  id: "crawl",
  title: "Crawl newest jobs on every board",
  schedule: "*/5 * * * *",
  async run() {
    const r = await crawl();
    const per = Object.entries(r.bySource).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`);
    const fails = Object.entries(r.failed).map(([k, v]) => `${k}: ${v}`);
    return {
      processed: r.boards,
      succeeded: r.boards - fails.length,
      failed: fails.length,
      message: `${r.fresh} new jobs${per.length ? ` (${per.join(", ")})` : ""}, ${r.linked} sent to users' searches${fails.length ? `; failed ${fails.join("; ")}` : ""}`,
    };
  },
};
