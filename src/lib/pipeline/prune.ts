import { sql } from "drizzle-orm";
import { db } from "@/db";
import { env } from "@/lib/env";
import type { JobDef } from "./run-job";

/** Statuses a user acted on: those jobs are kept forever, whatever their age. */
const KEEP = ["saved", "applying", "applied", "interview", "offer", "rejected"];

/**
 * Nightly cleanup so the DB stays small on a free VPS:
 *  - jobs posted (or first seen) over PRUNE_JOB_DAYS ago and not seen for 14 days, unless some user acted on them
 *    (user_jobs rows cascade; applications/emails keep their row with jobId set null)
 *  - expired fetch_cache rows, ai_cache older than 30 days, job_runs older than 30 days
 */
export async function prune(days = env.PRUNE_JOB_DAYS) {
  const keep = sql.join(KEEP.map((s) => sql`${s}`), sql`, `);
  const jobs = await db.execute(sql`
    delete from jobs j
    where coalesce(j."postedAt", j."firstSeenAt") < now() - make_interval(days => ${days})
      and j."lastSeenAt" < now() - interval '14 days'
      and not exists (select 1 from user_jobs uj where uj."jobId" = j.id and uj.status in (${keep}))`);
  const cache = await db.execute(sql`delete from fetch_cache where "expiresAt" < now()`);
  const ai = await db.execute(sql`delete from ai_cache where "createdAt" < now() - interval '30 days'`);
  const runs = await db.execute(sql`delete from job_runs where "startedAt" < now() - interval '30 days' and status <> 'running'`);
  return { jobs: jobs.count ?? 0, cache: cache.count ?? 0, ai: ai.count ?? 0, runs: runs.count ?? 0 };
}

export const pruneJob: JobDef = {
  id: "prune",
  title: "Delete old jobs and expired caches",
  schedule: "30 3 * * *",
  async run() {
    const r = await prune();
    return { processed: r.jobs, succeeded: r.jobs, failed: 0, message: `deleted ${r.jobs} old job(s), ${r.cache} cache row(s), ${r.ai} AI cache row(s), ${r.runs} run log(s)` };
  },
};
