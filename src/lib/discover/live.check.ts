/**
 * Real end-to-end search against live sources. Run: AI_MOCK=true npx tsx src/lib/discover/live.check.ts [sourceIds,comma]
 * Creates a test_a5_* user + search, prints the result, deletes the user (fetched jobs stay: they're real).
 */
import assert from "node:assert/strict";
import { desc, eq, like } from "drizzle-orm";
import { db, schema, sqlClient } from "@/db";
import { runSearch } from "@/lib/discover";

const sources = (process.argv[2] ?? "").split(",").filter(Boolean);
const [user] = await db.insert(schema.users).values({ username: `test_a5_live_${Date.now()}`, passwordHash: "x:y" }).returning();
try {
  await db.insert(schema.profiles).values({ userId: user.id, skills: ["react", "typescript", "python", "node.js", "sql"], headline: "CS student" });
  const [s] = await db
    .insert(schema.searches)
    .values({ userId: user.id, name: "live", keywords: "software engineer intern, software engineering intern", remoteOnly: false, jobType: "internship", sources, maxAgeDays: 30 })
    .returning();
  const t = Date.now();
  const r = await runSearch(user.id, s.id);
  console.log(JSON.stringify({ ...r, ms: Date.now() - t }, null, 1));
  const top = await db
    .select({ title: schema.jobs.title, company: schema.jobs.company, source: schema.jobs.source, score: schema.userJobs.score, ai: schema.userJobs.aiScore })
    .from(schema.userJobs)
    .innerJoin(schema.jobs, eq(schema.jobs.id, schema.userJobs.jobId))
    .where(eq(schema.userJobs.userId, user.id))
    .orderBy(desc(schema.userJobs.score))
    .limit(8);
  console.table(top);
  assert.ok(r.found > 0, "expected some jobs");
  const [after] = await db.select().from(schema.searches).where(eq(schema.searches.id, s.id));
  assert.ok(after.lastRunAt && after.lastResult);
  console.log("live.check ok");
} finally {
  await db.delete(schema.users).where(like(schema.users.username, "test_a5_%"));
  await sqlClient.end();
}
