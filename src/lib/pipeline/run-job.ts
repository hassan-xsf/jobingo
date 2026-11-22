import { eq } from "drizzle-orm";
import { db, schema, sqlClient } from "@/db";
import { env } from "@/lib/env";
import { pLimit } from "@/lib/sources/util";

/** Run fn for every item, n at a time. Jobs use it to process users in parallel. */
export async function eachLimit<T>(items: T[], fn: (item: T) => Promise<void>, n = env.WORKER_CONCURRENCY): Promise<void> {
  const limit = pLimit(n);
  await Promise.all(items.map((it) => limit(() => fn(it))));
}

export interface JobOutcome {
  processed: number;
  succeeded: number;
  failed: number;
  message?: string;
}

export interface JobDef {
  id: string;
  title: string;
  /** node-cron expression */
  schedule: string;
  /** Runs once for the whole system (all users inside). */
  run(opts: { limit?: number; userId?: number }): Promise<JobOutcome>;
}

/** Stable int key for pg_try_advisory_lock. */
function lockKey(id: string): number {
  let h = 0;
  for (const c of `jobingo:${id}`) h = (h * 31 + c.charCodeAt(0)) | 0;
  return h;
}

/** Run with an advisory lock (never twice at once) and a job_runs row. */
export async function runJob(def: JobDef, opts: { limit?: number; userId?: number } = {}) {
  const reserved = await sqlClient.reserve();
  try {
    const [{ locked }] = await reserved`select pg_try_advisory_lock(${lockKey(def.id)}) as locked`;
    if (!locked) return { status: "skipped" as const, processed: 0, succeeded: 0, failed: 0, message: "already running" };
    const started = Date.now();
    const [run] = await db.insert(schema.jobRuns).values({ job: def.id, userId: opts.userId ?? null, status: "running" }).returning();
    let status: "success" | "partial" | "error" = "success";
    let out: JobOutcome = { processed: 0, succeeded: 0, failed: 0 };
    try {
      out = await def.run(opts);
      status = out.failed && out.succeeded ? "partial" : out.failed ? "error" : "success";
    } catch (err) {
      status = "error";
      out.message = err instanceof Error ? err.message : String(err);
    }
    await db
      .update(schema.jobRuns)
      .set({ status, ...out, message: out.message?.slice(0, 2000) ?? null, finishedAt: new Date(), durationMs: Date.now() - started })
      .where(eq(schema.jobRuns.id, run.id));
    return { status, ...out, runId: run.id };
  } finally {
    await reserved`select pg_advisory_unlock(${lockKey(def.id)})`.catch(() => {});
    reserved.release();
  }
}
