import cron, { type ScheduledTask } from "node-cron";
import type { JobDef } from "../src/lib/pipeline/run-job";
import { runJob } from "../src/lib/pipeline/run-job";

/** CRON_<ID>_SCHEDULE overrides a job's schedule (id uppercased, "-" → "_"). */
export function scheduleFor(def: JobDef, env: Record<string, string | undefined> = process.env): string {
  return env[`CRON_${def.id.toUpperCase().replace(/-/g, "_")}_SCHEDULE`]?.trim() || def.schedule;
}

/** WORKER_JOBS="a,b" keeps only those jobs; empty = all. */
export function selectJobs(jobs: JobDef[], filter = process.env.WORKER_JOBS ?? ""): JobDef[] {
  const want = filter.split(",").map((s) => s.trim()).filter(Boolean);
  if (!want.length) return jobs;
  const unknown = want.filter((id) => !jobs.some((j) => j.id === id));
  if (unknown.length) throw new Error(`WORKER_JOBS has unknown job(s): ${unknown.join(", ")}`);
  return jobs.filter((j) => want.includes(j.id));
}

export function scheduleTable(jobs: JobDef[]): string {
  if (!jobs.length) return "(no jobs registered)";
  const w = Math.max(...jobs.map((j) => j.id.length), 3);
  return jobs.map((j) => `  ${j.id.padEnd(w)}  ${scheduleFor(j).padEnd(16)}  ${j.title}`).join("\n");
}

type RunResult = Awaited<ReturnType<typeof runJob>>;

export function formatRun(id: string, r: RunResult, ms: number): string {
  const run = "runId" in r && r.runId ? ` run=#${r.runId}` : "";
  const msg = r.message ? ` | ${r.message.replace(/\s+/g, " ").slice(0, 300)}` : "";
  return `${new Date().toISOString()} [${id}] ${r.status}${run} processed=${r.processed} ok=${r.succeeded} failed=${r.failed} ${(ms / 1000).toFixed(1)}s${msg}`;
}

/** Run one job now, log it, return the result. */
export async function runOnce(def: JobDef, log: (line: string) => void = console.log): Promise<RunResult> {
  const t = Date.now();
  const r = await runJob(def);
  log(formatRun(def.id, r, Date.now() - t));
  return r;
}

export interface Worker {
  /** Stop scheduling and wait (≤ timeoutMs) for in-flight runs. Resolves true if all finished. */
  stop(timeoutMs?: number): Promise<boolean>;
  inFlight(): string[];
}

export function startWorker(jobs: JobDef[], log: (line: string) => void = console.log): Worker {
  const running = new Map<string, Promise<unknown>>();
  const tasks: ScheduledTask[] = [];
  for (const def of jobs) {
    const expr = scheduleFor(def);
    if (!cron.validate(expr)) throw new Error(`Invalid schedule for ${def.id}: "${expr}"`);
    tasks.push(
      cron.schedule(expr, () => {
        // The advisory lock stops overlap across processes; this skips the tick inside this one.
        if (running.has(def.id)) return log(`${new Date().toISOString()} [${def.id}] skipped | previous run still going`);
        const p = runOnce(def, log)
          .catch((err) => log(`${new Date().toISOString()} [${def.id}] crashed | ${err instanceof Error ? err.stack : String(err)}`))
          .finally(() => running.delete(def.id));
        running.set(def.id, p);
      }),
    );
  }
  return {
    inFlight: () => [...running.keys()],
    async stop(timeoutMs = 120_000) {
      await Promise.all(tasks.map((t) => t.stop()));
      if (!running.size) return true;
      const timeout = new Promise<false>((r) => setTimeout(() => r(false), timeoutMs).unref());
      return Promise.race([Promise.allSettled([...running.values()]).then(() => true as const), timeout]);
    },
  };
}
