/**
 * Live DB check for store + scoring + rerank (AI_MOCK). Run: AI_MOCK=true npx tsx src/lib/discover/discover.check.ts
 * Creates user test_a5_*, jobs at company "Test A5 Co", deletes both after.
 */
import assert from "node:assert/strict";
import { and, eq, inArray, like } from "drizzle-orm";
import { db, schema, sqlClient } from "@/db";
import { aiRerank, compressDescription } from "@/lib/scoring/rerank";
import { linkUserJobs, upsertJobs } from "@/lib/sources/store";

const CO = "Test A5 Co";
const username = `test_a5_${Date.now()}`;
const [user] = await db.insert(schema.users).values({ username, passwordHash: "x:y" }).returning();
try {
  const base = { source: "lever", company: CO, location: "Remote - US", url: "https://jobs.lever.co/testa5/1" };
  const first = await upsertJobs([
    { ...base, title: "Frontend Intern", description: "short" },
    // same job twice in one batch with a richer description: must not error, richer wins
    { ...base, title: "Frontend  Intern", description: "React and TypeScript required. ".repeat(5), source: "linkedin" },
    { ...base, title: "Backend Intern", url: "https://jobs.lever.co/testa5/2", applyUrl: null },
    { ...base, title: "", url: "x" }, // dropped
  ]);
  assert.equal(first.length, 2);
  assert.ok(first.every((r) => r.isNew));
  const [fe] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, first[0].id));
  assert.ok(fe.description.startsWith("React"), "richer description kept");

  const again = await upsertJobs([{ ...base, title: "Backend Intern", url: "https://x/2", applyUrl: "https://apply/2", description: "Node.js and PostgreSQL experience required." }]);
  assert.equal(again.length, 1);
  assert.equal(again[0].isNew, false);
  const [be] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, again[0].id));
  assert.equal(be.applyUrl, "https://apply/2", "missing applyUrl filled");
  assert.equal(be.url, "https://jobs.lever.co/testa5/2", "url not overwritten");

  const ids = first.map((r) => r.id);
  assert.deepEqual((await linkUserJobs(user.id, null, ids)).sort(), [...ids].sort());
  assert.deepEqual(await linkUserJobs(user.id, null, ids), [], "second link is a no-op");

  // AI_MOCK: no key needed; writes aiScore.
  if (process.env.AI_MOCK === "true") {
    const r = await aiRerank(user.id, [{ jobId: ids[0], title: "Frontend Intern", company: CO, location: "Remote", description: fe.description }]);
    assert.equal(r.length, 1);
    const [uj] = await db.select().from(schema.userJobs).where(and(eq(schema.userJobs.userId, user.id), eq(schema.userJobs.jobId, ids[0])));
    assert.equal(uj.aiScore, 70);
  }

  const c = compressDescription("We are a great company founded in 1999. You have 2+ years of experience with React. We have snacks.\nMust know TypeScript.", 80);
  assert.ok(c.startsWith("You have 2+ years") && c.length <= 80, c);
  console.log("discover.check ok");
} finally {
  await db.delete(schema.users).where(like(schema.users.username, "test_a5_%"));
  const left = await db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.company, CO));
  if (left.length) await db.delete(schema.jobs).where(inArray(schema.jobs.id, left.map((l) => l.id)));
  await sqlClient.end();
}
