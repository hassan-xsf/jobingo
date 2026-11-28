// Self-check against the real DB: npx tsx src/lib/pipeline/prune.check.ts
// Uses jobs dated ~10 years back and prune(3000 days), so real data is never touched.
process.env.AI_MOCK = "true";
import assert from "node:assert/strict";
import { eq, like } from "drizzle-orm";

const { db, schema, sqlClient } = await import("@/db");
const { prune } = await import("./prune");

const CO = `Test Prune Co ${Date.now()}`;
const [user] = await db.insert(schema.users).values({ username: `test_prune_${Date.now()}`, passwordHash: "x:y" }).returning();
try {
  const old = new Date(Date.now() - 3650 * 86_400_000);
  const mk = (n: string, postedAt: Date, lastSeenAt: Date) => ({ source: "test", fingerprint: `${CO}|${n}`, url: `https://x.test/${n}`, title: n, company: CO, postedAt, firstSeenAt: postedAt, lastSeenAt });
  const [gone, saved, seen] = await db
    .insert(schema.jobs)
    .values([mk("gone", old, old), mk("saved", old, old), mk("seen", old, new Date())])
    .returning({ id: schema.jobs.id });
  await db.insert(schema.userJobs).values([
    { userId: user.id, jobId: gone.id, status: "new" },
    { userId: user.id, jobId: saved.id, status: "saved" },
  ]);
  const r = await prune(3000);
  assert.ok(r.jobs >= 1, JSON.stringify(r));
  const left = (await db.select({ id: schema.jobs.id }).from(schema.jobs).where(like(schema.jobs.company, CO))).map((x) => x.id).sort();
  assert.deepEqual(left, [saved.id, seen.id].sort(), "old unseen job deleted; saved and recently-seen kept");
  assert.equal((await db.select().from(schema.userJobs).where(eq(schema.userJobs.jobId, gone.id))).length, 0, "its user_jobs row cascaded");
  console.log("prune.check ok");
} finally {
  await db.delete(schema.users).where(eq(schema.users.id, user.id));
  await db.delete(schema.jobs).where(like(schema.jobs.company, CO));
  await sqlClient.end();
}
