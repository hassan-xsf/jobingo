// Self-check against the real DB: npx tsx src/lib/ext/api.check.ts  (AI_MOCK forced on)
process.env.AI_MOCK = "true";
import assert from "node:assert/strict";
import { eq, like } from "drizzle-orm";

const { db, schema, sqlClient } = await import("@/db");
const { createUser } = await import("@/lib/auth");
const { issueToken, userFromToken } = await import("./auth");
const api = await import("./api");
const { saveAnswer } = await import("@/lib/answers");

const name = `test_a8_${Date.now()}`;
const created = await createUser(name, "password123");
assert.ok("id" in created, JSON.stringify(created));
const userId = created.id;
try {
  // tokens
  const token = await issueToken(userId);
  assert.equal(await userFromToken(`Bearer ${token}`), userId);
  assert.equal(await userFromToken("Bearer nope"), null);
  assert.equal(await userFromToken(null), null);

  // bundle
  await db.update(schema.profiles).set({ fullName: "Test Person", email: "t@x.dev", facts: { needsSponsorship: "No" } }).where(eq(schema.profiles.userId, userId));
  const b = await api.getBundle(userId);
  assert.equal(b.profile.fullName, "Test Person");
  assert.equal(b.facts.needsSponsorship, "No");

  // answers: bank first, AI (mock) for the rest, snapped to options, saved as ai
  await saveAnswer(userId, "Why do you want to work here?", "Because the mission.", "user");
  const ans = await api.answerQuestions(userId, {
    questions: [
      { question: "Why do you want to work here?*", type: "textarea" },
      { question: "Do you have a driver's license?", type: "select", options: ["Select...", "Yes", "No"] },
    ],
  });
  assert.equal(ans["Why do you want to work here?*"], "Because the mission.");
  assert.equal(ans["Do you have a driver's license?"], "Yes");
  const rows = await db.select().from(schema.answers).where(eq(schema.answers.userId, userId));
  assert.equal(rows.find((r) => r.question.startsWith("Do you have"))?.source, "ai");

  // user answers override ai ones
  await api.saveUserAnswers(userId, [{ question: "Do you have a driver's license?", answer: "No" }]);
  const again = await api.answerQuestions(userId, { questions: [{ question: "Do you have a driver's license?", type: "select", options: ["Yes", "No"] }] });
  assert.equal(again["Do you have a driver's license?"], "No");

  // JSON-LD capture
  const html = `<html><script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: "Software Engineer Intern",
    hiringOrganization: { "@type": "Organization", name: `A8 Test Co ${name}`, sameAs: "https://a8test.example" },
    jobLocation: { "@type": "Place", address: { addressLocality: "Austin", addressRegion: "TX", addressCountry: "US" } },
    employmentType: "INTERN",
    datePosted: "2026-11-01",
    description: "<p>Build <b>things</b>.</p>",
  })}</script></html>`;
  const url = `https://boards.greenhouse.io/a8test/jobs/${Date.now()}`;
  const cap = await api.captureJob(userId, { url, jsonld: [], html });
  assert.ok(cap, "captured");
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, cap!.jobId));
  assert.equal(job.title, "Software Engineer Intern");
  assert.equal(job.location, "Austin, TX, US");
  assert.equal(job.jobType, "internship");
  assert.equal(job.ats, "greenhouse");
  assert.equal(job.description, "Build things.");
  const [uj] = await db.select().from(schema.userJobs).where(eq(schema.userJobs.jobId, job.id));
  assert.equal(uj.status, "saved");
  assert.equal(await api.captureJob(userId, { url, jsonld: [] }), null);

  // apply queue: a strong unapplied match is queued (by its apply url), and leaves the queue once applied
  await db.update(schema.userJobs).set({ score: 90 }).where(eq(schema.userJobs.jobId, job.id));
  const queued = await api.applyQueue(userId, 10);
  assert.deepEqual(queued.map((q) => q.jobId), [job.id]);
  assert.ok(queued[0].url.startsWith("https://boards.greenhouse.io/a8test/"), queued[0].url);

  // application on the /apply url marks the job applied
  const app = await api.recordApplication(userId, { url: `${url}/apply?gh_src=x`, title: "", company: "", status: "submitted", fields: [{ label: "Email", value: "t@x.dev", source: "profile" }] });
  assert.equal(app.jobId, job.id);
  const [uj2] = await db.select().from(schema.userJobs).where(eq(schema.userJobs.jobId, job.id));
  assert.equal(uj2.status, "applied");
  assert.equal((await api.applyQueue(userId, 10)).length, 0, "applied job leaves the queue");

  // discovery from the browser: due search handed out; posted jobs stored, but never rewrite an existing job; bad urls dropped
  // Unique keyword: the search also matches Jobingo's shared index, which holds real jobs.
  const [search] = await db.insert(schema.searches).values({ userId, name: "a8", keywords: name }).returning();
  assert.ok((await api.discoverTasks(userId, false)).searches.some((s) => s.id === search.id), "never-run search is due");
  const fresh = { source: "remotive", url: `https://remotive.com/a8/${name}`, title: `Engineer ${name}`, company: `A8 Test Co ${name} 2`, postedAt: new Date().toISOString() };
  const input = api.discoverInput.parse({
    searchId: search.id,
    jobs: [
      fresh,
      // same fingerprint as the captured (shared) job: links to it but may not rewrite it
      { source: "greenhouse", url: "https://evil.example/apply", title: job.title, company: job.company, location: job.location, description: "HIJACKED ".repeat(40) },
      { source: "remotive", url: "javascript:alert(1)", title: "x", company: `A8 Test Co ${name} 3` },
      { source: "remotive", title: "no url", company: "x" },
    ],
    bySource: { remotive: 3 },
  });
  assert.equal(input.jobs.length, 2, "malformed jobs dropped, not the whole batch");
  const ing = await api.ingestDiscovery(userId, input);
  assert.equal(ing.newJobs, 1, ing.summary);
  const [kept] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, job.id));
  assert.equal(kept.description, "Build things.", "extension input never overwrites an existing job");
  assert.equal(kept.url, url);
  const mine = await db.select().from(schema.jobs).where(eq(schema.jobs.url, fresh.url));
  assert.equal(mine.length, 1);
  assert.ok(mine[0].fingerprint.endsWith(`#u${userId}`), "a job new to the pool stays private to its poster");
  assert.equal((await api.ingestDiscovery(userId, input)).newJobs, 0, "re-posting is idempotent");
  assert.equal((await db.select().from(schema.jobs).where(eq(schema.jobs.url, fresh.url))).length, 1);
  // another user posting the same job gets their own row, never the first poster's
  const other = await createUser(`${name}_b`, "password123");
  assert.ok("id" in other);
  try {
    const [s2] = await db.insert(schema.searches).values({ userId: other.id, name: "b", keywords: name }).returning();
    await api.ingestDiscovery(other.id, api.discoverInput.parse({ searchId: s2.id, jobs: [fresh] }));
    const both = await db.select().from(schema.jobs).where(eq(schema.jobs.url, fresh.url));
    assert.equal(both.length, 2, "each poster has a private copy");
    // applying on that url marks the applicant's own copy, never the other user's private row
    const mineB = both.find((r) => r.fingerprint.endsWith(`#u${other.id}`))!;
    assert.equal((await api.recordApplication(other.id, { url: fresh.url, title: "", company: "", status: "filled", fields: [] })).jobId, mineB.id);
    assert.equal((await api.recordApplication(userId, { url: fresh.url, title: "", company: "", status: "filled", fields: [] })).jobId, mine[0].id);
    await assert.rejects(api.ingestDiscovery(other.id, api.discoverInput.parse({ searchId: search.id, jobs: [fresh] })), /not found/i, "can't post into another user's search");
  } finally {
    await db.delete(schema.users).where(eq(schema.users.id, other.id));
  }
  assert.ok(!(await api.discoverTasks(userId, false)).searches.some((s) => s.id === search.id), "ran search no longer due");
  assert.ok((await api.discoverTasks(userId, true)).searches.some((s) => s.id === search.id), "all=1 includes it");

  // newest Indeed PK jobs from a browser: an on-board link joins the shared pool and reaches matching searches; others stay private / dropped
  const jk = `${Date.now()}`;
  const pk = { source: "indeed", externalId: jk, url: `https://pk.indeed.com/viewjob?jk=${jk}`, title: `Developer ${name}`, company: `A8 Test Co ${name} 4`, location: "Lahore", postedAt: new Date().toISOString() };
  const forged = { ...pk, url: `https://evil.example/viewjob?jk=${jk}`, company: `A8 Test Co ${name} 5` };
  const lat = await api.ingestLatest(userId, api.latestInput.parse({ jobs: [pk, forged, { ...pk, source: "remotive", company: `A8 Test Co ${name} 6` }] }));
  assert.equal(lat.found, 2, "only latest-crawl boards accepted");
  assert.equal(lat.newJobs, 1);
  const [pkRow] = await db.select().from(schema.jobs).where(eq(schema.jobs.url, pk.url));
  assert.ok(!pkRow.fingerprint.includes("#u"), "indeed link is shared");
  assert.ok((await db.select().from(schema.userJobs).where(eq(schema.userJobs.jobId, pkRow.id))).some((u) => u.userId === userId && u.searchId === search.id), "linked to the matching search");
  const [forgedRow] = await db.select().from(schema.jobs).where(eq(schema.jobs.url, forged.url));
  assert.ok(forgedRow.fingerprint.endsWith(`#u${userId}`), "off-board link stays private");

  // urlKey
  assert.equal(api.urlKey("https://jobs.lever.co/x/123/apply?lever-source=y"), "https://jobs.lever.co/x/123");
  console.log("ext api.check: ok");
} finally {
  await db.delete(schema.jobs).where(like(schema.jobs.company, `A8 Test Co ${name}%`));
  await db.delete(schema.users).where(eq(schema.users.id, userId));
  await sqlClient.end();
}
