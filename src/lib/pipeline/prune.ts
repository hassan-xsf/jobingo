import { sql } from "drizzle-orm";
import { db } from "@/db";
import { pruneScreenshots } from "@/lib/apply/screenshots";
import { env } from "@/lib/env";
import { jobKey, samePlace } from "@/lib/sources/normalize";
import type { JobDef } from "./run-job";

/** Statuses a user acted on: those jobs are kept forever, whatever their age. */
const KEEP = ["saved", "applying", "attention", "applied", "responded", "interview", "offer", "accepted", "rejected"];

/**
 * Nightly cleanup so the DB stays small on a free VPS:
 *  - jobs posted (or first seen) over PRUNE_JOB_DAYS ago and not seen for 14 days, unless some user acted on them
 *    (user_jobs rows cascade; applications/emails keep their row with jobId set null)
 *  - expired fetch_cache rows, ai_cache older than 30 days, job_runs older than 30 days
 */
/** Move everything that points at job `from` to job `to`, then delete `from`. A user's acted-on status wins over "new". */
async function mergeJob(from: number, to: number) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`delete from user_jobs a using user_jobs b where a."jobId" = ${from} and b."jobId" = ${to} and a."userId" = b."userId" and (a.status = 'new' or b.status <> 'new')`);
    await tx.execute(sql`delete from user_jobs b using user_jobs a where b."jobId" = ${to} and a."jobId" = ${from} and a."userId" = b."userId"`);
    await tx.execute(sql`update user_jobs set "jobId" = ${to} where "jobId" = ${from}`);
    await tx.execute(sql`update applications set "jobId" = ${to} where "jobId" = ${from}`);
    await tx.execute(sql`update emails set "jobId" = ${to} where "jobId" = ${from}`);
    await tx.execute(sql`update jobs t set "lastSeenAt" = greatest(t."lastSeenAt", f."lastSeenAt") from jobs f where t.id = ${to} and f.id = ${from}`);
    await tx.execute(sql`delete from jobs where id = ${from}`);
  });
}

/**
 * One row per job: a private (browser-found) copy of a shared job, or the same job on two boards with places that
 * don't contradict (samePlace), merges into the oldest shared row. Private rows never absorb anything.
 */
export async function mergeDuplicates(): Promise<number> {
  const key = sql`split_part(split_part(fingerprint, '#u', 1), '|', 1) || '|' || split_part(split_part(fingerprint, '#u', 1), '|', 2)`;
  const rows = (await db.execute(sql`
    select id, source, fingerprint from jobs where ${key} in (select ${key} from jobs group by 1 having count(*) > 1) order by id`)) as unknown as { id: number; source: string; fingerprint: string }[];
  const groups = new Map<string, typeof rows>();
  for (const r of rows) groups.set(jobKey(r.fingerprint), [...(groups.get(jobKey(r.fingerprint)) ?? []), r]);
  let merged = 0;
  for (const group of groups.values()) {
    const keepers: typeof rows = [];
    for (const r of group.filter((r) => !r.fingerprint.includes("#u"))) {
      const into = keepers.find((k) => k.source !== r.source && samePlace(k.fingerprint, r.fingerprint));
      if (!into) keepers.push(r);
      else {
        await mergeJob(r.id, into.id);
        merged++;
      }
    }
    for (const r of group.filter((r) => r.fingerprint.includes("#u"))) {
      const into = keepers.find((k) => k.fingerprint === r.fingerprint.split("#u")[0]) ?? keepers.find((k) => samePlace(k.fingerprint, r.fingerprint));
      if (into) {
        await mergeJob(r.id, into.id);
        merged++;
      }
    }
  }
  return merged;
}

export async function prune(days = env.PRUNE_JOB_DAYS) {
  const merged = await mergeDuplicates();
  const keep = sql.join(KEEP.map((s) => sql`${s}`), sql`, `);
  const jobs = await db.execute(sql`
    delete from jobs j
    where coalesce(j."postedAt", j."firstSeenAt") < now() - make_interval(days => ${days})
      and j."lastSeenAt" < now() - interval '14 days'
      and not exists (select 1 from user_jobs uj where uj."jobId" = j.id and uj.status in (${keep}))`);
  const cache = await db.execute(sql`delete from fetch_cache where "expiresAt" < now()`);
  const ai = await db.execute(sql`delete from ai_cache where "createdAt" < now() - interval '30 days'`);
  const runs = await db.execute(sql`delete from job_runs where "startedAt" < now() - interval '30 days' and status <> 'running'`);
  const screenshots = await pruneScreenshots();
  return { merged, jobs: jobs.count ?? 0, cache: cache.count ?? 0, ai: ai.count ?? 0, runs: runs.count ?? 0, screenshots };
}

export const pruneJob: JobDef = {
  id: "prune",
  title: "Delete old jobs and expired caches",
  schedule: "30 3 * * *",
  async run() {
    const r = await prune();
    return { processed: r.jobs, succeeded: r.jobs, failed: 0, message: `merged ${r.merged} duplicate job(s), deleted ${r.jobs} old job(s), ${r.cache} cache row(s), ${r.ai} AI cache row(s), ${r.runs} run log(s), ${r.screenshots} orphaned screenshot(s)` };
  },
};
