import assert from "node:assert/strict";
import type { JobDef } from "../src/lib/pipeline/run-job";
import { formatRun, scheduleFor, scheduleTable, selectJobs } from "./scheduler";

const job = (id: string): JobDef => ({ id, title: id, schedule: "*/5 * * * *", run: async () => ({ processed: 0, succeeded: 0, failed: 0 }) });
const jobs = [job("discover"), job("email-send")];

assert.equal(scheduleFor(jobs[1], { CRON_EMAIL_SEND_SCHEDULE: "0 9 * * *" }), "0 9 * * *");
assert.equal(scheduleFor(jobs[1], {}), "*/5 * * * *");
assert.deepEqual(selectJobs(jobs, "").map((j) => j.id), ["discover", "email-send"]);
assert.deepEqual(selectJobs(jobs, " email-send ").map((j) => j.id), ["email-send"]);
assert.throws(() => selectJobs(jobs, "nope"), /unknown job/);
assert.match(scheduleTable(jobs), /email-send\s+\*\/5/);
assert.equal(scheduleTable([]), "(no jobs registered)");
assert.match(
  formatRun("discover", { status: "success", processed: 3, succeeded: 2, failed: 1, runId: 7, message: "a\nb" }, 1500),
  /\[discover\] success run=#7 processed=3 ok=2 failed=1 1\.5s \| a b$/,
);
console.log("scheduler.check ok");
