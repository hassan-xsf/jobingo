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
  // Extension ran the search: the server runs only its server-only sources, appends to the summary, keeps lastRunAt.
  const { discoverJob } = await import("@/lib/discover");
  const ranAt = new Date(Date.now() - 60_000);
  const [s] = await db
    .insert(schema.searches)
    .values({ userId: user.id, name: "ext", keywords: "zzqx nonexistent role", sources: ["ats-search", "remotive"], lastRunAt: ranAt, lastResult: "from browser" })
    .returning();
  await discoverJob.run({ userId: user.id });
  const [after] = await db.select().from(schema.searches).where(eq(schema.searches.id, s.id));
  assert.equal(after.lastRunAt?.getTime(), ranAt.getTime(), "extension's lastRunAt kept");
  assert.ok(after.serverRunAt, "serverRunAt set");
  assert.match(after.lastResult ?? "", /^from browser \| server: /);
  assert.doesNotMatch(after.lastResult ?? "", /remotive/, "browser sources not re-run by the server");
  await discoverJob.run({ userId: user.id });
  const [again2] = await db.select().from(schema.searches).where(eq(schema.searches.id, s.id));
  assert.equal(again2.serverRunAt?.getTime(), after.serverRunAt.getTime(), "not re-run until stale");

  // ── The index: past finds serve new searches; browser finds on the board's own site are shared at once ──
  const { findIndexedJobs } = await import("@/lib/sources/store");
  const { seedFromIndex, searchKey } = await import("@/lib/discover");
  const [b] = await db.insert(schema.users).values({ username: `test_a5_b_${Date.now()}`, passwordHash: "x:y" }).returning();
  const iq = { keywords: "zeta analyst, zeta plumber", location: "", remoteOnly: false, jobType: "any", maxAgeDays: 14 };
  const [server] = await upsertJobs([{ source: "lever", company: CO, title: "Zeta Analyst", location: "Lahore", url: "https://jobs.lever.co/testa5/z" }]);
  const olx = { source: "olx", company: CO, title: "Zeta Plumber", location: "Karachi", url: "https://www.olx.com.pk/item/zeta-plumber-iid-1" };
  const [mine] = await upsertJobs([olx], { untrustedFrom: user.id });
  assert.ok((await findIndexedJobs(user.id, iq, [])).includes(mine.id), "own browser find is visible to its finder");
  assert.ok((await findIndexedJobs(b.id, iq, [])).includes(mine.id), "a browser find on the board's own site is shared at once");
  assert.ok((await findIndexedJobs(b.id, iq, [])).includes(server.id), "server finds are shared");
  assert.deepEqual(await findIndexedJobs(b.id, iq, ["remotive"]), [], "the search's sources are respected");
  const [theirs] = await upsertJobs([olx], { untrustedFrom: b.id });
  assert.equal(theirs.id, mine.id, "second user's report reuses the shared row");
  const [shared] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, mine.id));
  assert.doesNotMatch(shared.fingerprint, /#u/);
  // A private copy saved before this rule becomes the shared row instead of a duplicate.
  const { normalizeRawJob } = await import("@/lib/sources/normalize");
  const legacy = normalizeRawJob({ ...olx, title: "Zeta Legacy", url: "https://www.olx.com.pk/item/zeta-legacy-iid-2" });
  const [old] = await db.insert(schema.jobs).values({ ...legacy, fingerprint: `${legacy.fingerprint}#u${user.id}` }).returning();
  const [re] = await upsertJobs([{ ...olx, title: "Zeta Legacy", url: "https://www.olx.com.pk/item/zeta-legacy-iid-2" }], { untrustedFrom: b.id });
  assert.equal(re.id, old.id, "older private copy promoted, not duplicated");
  // A link off the board never gets shared, however many users report it.
  const forged = { ...olx, title: "Zeta Forged", url: "https://evil.example/olx.com.pk/item/x" };
  await upsertJobs([forged], { untrustedFrom: user.id });
  const [f2] = await upsertJobs([forged], { untrustedFrom: b.id });
  const [f2row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, f2.id));
  assert.match(f2row.fingerprint, new RegExp(`#u${b.id}$`));  // A new search starts with what the index holds; boards still run (lastRunAt stays empty).
  const [bs] = await db.insert(schema.searches).values({ userId: b.id, name: "idx", keywords: "Zeta Analyst" }).returning();
  const seeded = await seedFromIndex(b.id, bs.id);
  assert.ok(seeded.newJobs >= 1, seeded.summary);
  const [bsAfter] = await db.select().from(schema.searches).where(eq(schema.searches.id, bs.id));
  assert.equal(bsAfter.lastRunAt, null);
  assert.equal(searchKey("rozee", { ...iq, keywords: "Zeta Plumber,zeta  analyst" }), searchKey("rozee", iq));

  // The same job from another board with a vaguer place updates the stored row; the same board's other city is another opening.
  const [pkWide] = await upsertJobs([{ source: "brightspyre", company: CO, title: "Zeta Welder", location: "Pakistan", url: "https://www.brightspyre.com/jobs/zeta-1" }]);
  const [gilgit] = await upsertJobs([{ source: "mansab", company: CO, title: "Zeta Welder", location: "Gilgit", url: "https://mansab.pk/jobs/zeta-1" }]);
  assert.equal(gilgit.id, pkWide.id, "other board, vaguer place: one row");
  assert.equal(gilgit.isNew, false);
  const [hunza] = await upsertJobs([{ source: "brightspyre", company: CO, title: "Zeta Welder", location: "Hunza", url: "https://www.brightspyre.com/jobs/zeta-2" }]);
  assert.notEqual(hunza.id, pkWide.id, "same board, other city: its own row");

  // Crawler: a job just stored goes to every matching active search, without the search running.
  const { matchNewJobs, crawlDue, tooOld } = await import("@/lib/discover/crawl");
  assert.ok(tooOld(new Date(Date.now() - 50 * 86_400_000)) && !tooOld(new Date()) && !tooOld(null), "crawler skips jobs past the close age, keeps undated");
  const [cs] = await db.insert(schema.searches).values({ userId: b.id, name: "crawl", keywords: "zeta courier", location: "Lahore" }).returning();
  const [cj] = await upsertJobs([{ source: "mustakbil", company: CO, title: "Zeta Courier", location: "Lahore, Pakistan", url: "https://www.mustakbil.com/jobs/job/999999991" }]);
  const [far] = await upsertJobs([{ source: "mustakbil", company: CO, title: "Zeta Courier", location: "Quetta", url: "https://www.mustakbil.com/jobs/job/999999992" }]);
  assert.ok((await matchNewJobs([cj.id, far.id])) >= 1);
  const got = await db.select().from(schema.userJobs).where(eq(schema.userJobs.userId, b.id));
  assert.equal(got.find((g) => g.jobId === cj.id)?.searchId, cs.id, "linked to the search it matched");
  assert.ok(!got.some((g) => g.jobId === far.id), "wrong city not linked");
  assert.ok(crawlDue("rozee") && crawlDue("mansab"), "never-crawled boards are due");

  // Deleting a search drops its untouched jobs; ones another search matches re-link there; acted-on ones stay.
  const { deleteSearchAndJobs } = await import("@/lib/discover");
  const [ws] = await db.insert(schema.searches).values({ userId: b.id, name: "wide", keywords: "zeta courier" }).returning();
  await seedFromIndex(b.id, ws.id);
  const linkOf = async (jobId: number) => (await db.select().from(schema.userJobs).where(and(eq(schema.userJobs.userId, b.id), eq(schema.userJobs.jobId, jobId))))[0];
  assert.equal((await linkOf(far.id))?.searchId, ws.id);
  const [ks] = await db.insert(schema.searches).values({ userId: b.id, name: "keep", keywords: "zeta keeper" }).returning();
  const [kj] = await upsertJobs([{ source: "mustakbil", company: CO, title: "Zeta Keeper", location: "Lahore", url: "https://www.mustakbil.com/jobs/job/999999993" }]);
  await seedFromIndex(b.id, ks.id);
  assert.equal(await deleteSearchAndJobs(b.id, ks.id, false), 0);
  assert.equal((await linkOf(kj.id))?.status, "new", "plain delete keeps every job");
  assert.equal(await deleteSearchAndJobs(b.id, cs.id, true), 1);
  assert.equal((await linkOf(cj.id))?.searchId, ws.id, "job the other search also matches is kept, under it");
  await db.update(schema.userJobs).set({ status: "applied" }).where(and(eq(schema.userJobs.userId, b.id), eq(schema.userJobs.jobId, far.id)));
  await deleteSearchAndJobs(b.id, ws.id, true);
  assert.equal(await linkOf(cj.id), undefined, "untouched job gone");
  assert.equal((await linkOf(far.id))?.status, "applied", "applied job stays");
  console.log("discover.check ok");
} finally {
  await db.delete(schema.users).where(like(schema.users.username, "test_a5_%"));
  const left = await db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.company, CO));
  if (left.length) await db.delete(schema.jobs).where(inArray(schema.jobs.id, left.map((l) => l.id)));
  await sqlClient.end();
}
