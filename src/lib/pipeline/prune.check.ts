// Self-check against the real DB: npx tsx src/lib/pipeline/prune.check.ts
// Uses jobs dated ~10 years back and prune(3000 days), so real data is never touched.
process.env.AI_MOCK = "true";
import assert from "node:assert/strict";
import { eq, inArray, like } from "drizzle-orm";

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
  // Screenshots: an old file no application points at is deleted (deleted user / application); a used or fresh one stays.
  const { mkdir, writeFile, utimes } = await import("node:fs/promises");
  const { existsSync } = await import("node:fs");
  await mkdir("screenshots", { recursive: true });
  const shot = (n: string) => `screenshots/apply-test-prune-${Date.now()}-${n}.png`;
  const [orphan, usedShot, fresh] = [shot("orphan"), shot("used"), shot("fresh")];
  for (const f of [orphan, usedShot, fresh]) await writeFile(f, "x");
  const hourAgo = new Date(Date.now() - 2 * 3_600_000);
  for (const f of [orphan, usedShot]) await utimes(f, hourAgo, hourAgo);
  await db.insert(schema.applications).values({ userId: user.id, method: "auto", status: "filled", screenshot: usedShot });
  const r = await prune(3000);
  assert.ok(!existsSync(orphan), "orphaned screenshot deleted");
  assert.ok(existsSync(usedShot) && existsSync(fresh), "used and fresh screenshots kept");
  const { removeScreenshots } = await import("@/lib/apply/screenshots");
  await removeScreenshots([usedShot, fresh, "../package.json"]);
  assert.ok(!existsSync(usedShot) && existsSync("package.json"), "deleting an application removes its file, never one outside ./screenshots");
  assert.ok(r.jobs >= 1, JSON.stringify(r));
  const left = (await db.select({ id: schema.jobs.id }).from(schema.jobs).where(like(schema.jobs.company, CO))).map((x) => x.id).sort();
  assert.deepEqual(left, [saved.id, seen.id].sort(), "old unseen job deleted; saved and recently-seen kept");
  assert.equal((await db.select().from(schema.userJobs).where(eq(schema.userJobs.jobId, gone.id))).length, 0, "its user_jobs row cascaded");

  // Duplicates: a private copy and another board's vaguer listing fold into the oldest shared row; a user's status survives.
  const { mergeDuplicates } = await import("./prune");
  const { samePlace } = await import("@/lib/sources/normalize");
  assert.ok(samePlace("a|b|pakistan", "a|b|gilgit") && samePlace("a|b|lahore ferozepur road", "a|b|lahore") && samePlace("a|b|", "a|b|karachi#u3"));
  assert.ok(!samePlace("a|b|gilgit", "a|b|hunza") && !samePlace("a|b|lahore", "a|b|lahorex"));
  const fp = (place: string) => `${CO.toLowerCase()}|welder|${place}`;
  const now = new Date();
  const dup = (source: string, f: string) => ({ source, fingerprint: f, url: `https://x.test/${f}`, title: "Welder", company: CO, postedAt: now });
  const [keep, vague, priv, other, sameBoard] = await db
    .insert(schema.jobs)
    .values([dup("mansab", fp("gilgit")), dup("brightspyre", fp("pakistan")), dup("olx", `${fp("gilgit")}#u${user.id}`), dup("rozee", fp("hunza")), dup("mansab", fp("skardu"))])
    .returning({ id: schema.jobs.id });
  await db.insert(schema.userJobs).values([
    { userId: user.id, jobId: keep.id, status: "new" },
    { userId: user.id, jobId: priv.id, status: "applied" },
  ]);
  const [app] = await db.insert(schema.applications).values({ userId: user.id, jobId: vague.id, method: "manual", status: "submitted" }).returning();
  assert.ok((await mergeDuplicates()) >= 2);
  const ids = (await db.select({ id: schema.jobs.id }).from(schema.jobs).where(like(schema.jobs.fingerprint, `${CO.toLowerCase()}|welder|%`))).map((x) => x.id).sort();
  assert.deepEqual(ids, [keep.id, other.id, sameBoard.id].sort(), "vague + private merged; other city on another board and another opening on the same board kept");
  const moved = await db.select().from(schema.userJobs).where(inArray(schema.userJobs.jobId, [keep.id, priv.id]));
  assert.deepEqual(moved.map((m) => [m.jobId, m.status]), [[keep.id, "applied"]], "one link left, on the kept row; acted-on status beats new");
  assert.equal((await db.select().from(schema.applications).where(eq(schema.applications.id, app.id)))[0].jobId, keep.id, "application moved");
  console.log("prune.check ok");
} finally {
  await db.delete(schema.users).where(eq(schema.users.id, user.id));
  await db.delete(schema.jobs).where(like(schema.jobs.company, CO));
  await sqlClient.end();
}
