import "../src/lib/load-env";
import { JOBS, findJob } from "../src/lib/pipeline/registry";
import { runJob } from "../src/lib/pipeline/run-job";
import { sqlClient } from "../src/db";

// npm run job -- <id|all> [--limit N] [--user N]
const args = process.argv.slice(2);
const id = args[0];
const flag = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? Number(args[i + 1]) : undefined;
};
const opts = { limit: flag("limit"), userId: flag("user") };
const list = id === "all" ? JOBS : [findJob(id ?? "")].filter((j) => !!j);
if (!list.length) {
  console.error(`Unknown job "${id}". Jobs: ${JOBS.map((j) => j.id).join(", ")}, all`);
  process.exit(2);
}
let bad = false;
for (const def of list) {
  const r = await runJob(def, opts);
  console.log(JSON.stringify({ job: def.id, ...r }));
  if (r.status === "error") bad = true;
}
await sqlClient.end();
process.exit(bad ? 1 : 0);
