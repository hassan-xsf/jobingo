// Dev tool: run every server source once (latest page 1, else a search) and print how many jobs each returns.
// Run on any box to see which boards its IP can reach: npx tsx scripts/probe-sources.ts [ids,comma]
import { sqlClient } from "@/db";
import { SOURCES } from "@/lib/sources";
import { pLimit } from "@/lib/sources/util";

const only = (process.argv[2] ?? "").split(",").filter(Boolean);
const q = { keywords: "developer, engineer, manager", location: "Pakistan", remoteOnly: false, jobType: "any", maxAgeDays: 30, limit: 50, userId: 0 };
const limit = pLimit(4);
const rows = await Promise.all(
  SOURCES.filter((s) => !s.browserOnly && (!only.length || only.includes(s.id))).map((s) =>
    limit(async () => {
      const t = Date.now();
      try {
        const jobs = await Promise.race([
          s.latest ? s.latest(1) : s.search({ ...q, deadline: Date.now() + 40_000 }),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout 60s")), 60_000)),
        ]);
        return { id: s.id, mode: s.latest ? "latest" : "search", jobs: jobs.length, ms: Date.now() - t, error: "" };
      } catch (e) {
        return { id: s.id, mode: s.latest ? "latest" : "search", jobs: 0, ms: Date.now() - t, error: String((e as Error).message).slice(0, 90) };
      }
    }),
  ),
);
console.table(rows);
await sqlClient.end();
process.exit(0);
