import "../src/lib/load-env";
import { sqlClient } from "../src/db";
import { JOBS, findJob } from "../src/lib/pipeline/registry";
import { runOnce, scheduleTable, selectJobs, startWorker } from "./scheduler";

// npm run worker                    schedule every job (WORKER_JOBS=a,b to pick)
// npm run worker -- --once <id>     run one job now and exit
// npm run worker -- --help          print the schedule table

const args = process.argv.slice(2);

process.on("uncaughtException", (err) => {
  console.error(`[worker] uncaught exception: ${err.stack ?? err}`);
  process.exit(1);
});
process.on("unhandledRejection", (err) => {
  console.error(`[worker] unhandled rejection: ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});

if (args.includes("--help") || args.includes("-h")) {
  console.log(`Usage: npm run worker [-- --once <job> | --help]\n\nJobs:\n${scheduleTable(JOBS)}\n\nEnv: WORKER_JOBS=a,b  CRON_<JOB>_SCHEDULE="*/5 * * * *"`);
  process.exit(0);
}

const onceAt = args.indexOf("--once");
if (onceAt >= 0) {
  const def = findJob(args[onceAt + 1] ?? "");
  if (!def) {
    console.error(`Unknown job "${args[onceAt + 1] ?? ""}". Jobs: ${JOBS.map((j) => j.id).join(", ") || "(none)"}`);
    process.exit(2);
  }
  const r = await runOnce(def);
  await sqlClient.end({ timeout: 5 });
  process.exit(r.status === "error" ? 1 : 0);
}

let jobs: typeof JOBS;
try {
  jobs = selectJobs(JOBS);
} catch (err) {
  console.error(`[worker] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}
console.log(`[worker] starting with ${jobs.length} job(s), TZ=${process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone}\n${scheduleTable(jobs)}`);
const worker = startWorker(jobs);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) {
    console.log(`[worker] ${signal} again: forcing exit`);
    process.exit(1);
  }
  stopping = true;
  const busy = worker.inFlight();
  console.log(`[worker] ${signal}: stopping${busy.length ? `, waiting for ${busy.join(", ")}` : ""}`);
  const clean = await worker.stop(Number(process.env.WORKER_SHUTDOWN_TIMEOUT_MS) || 120_000);
  if (!clean) console.log(`[worker] timed out waiting for ${worker.inFlight().join(", ")}`);
  await sqlClient.end({ timeout: 5 }).catch(() => {});
  process.exit(clean ? 0 : 1);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
