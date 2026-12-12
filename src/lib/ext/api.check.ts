// Self-check against the real DB: npx tsx src/lib/ext/api.check.ts  (AI_MOCK forced on)
process.env.AI_MOCK = "true";
import assert from "node:assert/strict";
import { and, eq, like } from "drizzle-orm";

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

  // never guessed by AI: work authorization, self-ID, links, someone else's name
  const never = await api.answerQuestions(userId, {
    questions: [
      { question: "Are you legally authorized to work in the United States?", type: "select", options: ["Yes", "No"] },
      { question: "Gender", type: "select", options: ["Man", "Woman"] },
      { question: "LinkedIn URL", type: "text" },
      { question: "If you were referred by an employee, enter their name", type: "text" },
    ],
  });
  assert.deepEqual(never, {}, "AI never answers these");

  // cover letter: one per job through the AI layer (mock here); off with AI for unknown fields
  const letter = await api.coverLetter(userId, { title: "Backend Engineer", company: "Acme", description: "Node" });
  assert.match(letter ?? "", /Acme/);
  const { setSetting } = await import("@/lib/settings");
  await setSetting(userId, "ai", { useAiForUnknownFields: false });
  assert.equal(await api.coverLetter(userId, { title: "Backend Engineer", company: "Acme", description: "Node" }), null, "AI off: no letter");
  await setSetting(userId, "ai", { useAiForUnknownFields: true });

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

  // ── apply tracking (QA: jobId null, duplicates, queue drops) ──
  {
    const { upsertJobs, linkUserJobs } = await import("@/lib/sources/store");
    const A = schema.applications;
    const t = Date.now();
    const [lever, gh, other] = await upsertJobs([
      { source: "lever", url: `https://jobs.lever.co/a8co${t}/abc-${t}/apply`, title: `Lever Eng ${name}`, company: `A8 Test Co ${name} L` },
      { source: "greenhouse", externalId: `a8gh${t}:${t}`, url: `https://job-boards.greenhouse.io/a8gh${t}/jobs/${t}`, title: `GH Eng ${name}`, company: `A8 Test Co ${name} G`, ats: "greenhouse" },
      { source: "lever", url: `https://jobs.lever.co/a8co${t}/zzz-${t}`, title: `Other Eng ${name}`, company: `A8 Test Co ${name} O` },
    ]);
    await linkUserJobs(userId, null, [lever.id, gh.id]);
    // jobs.url ending in /apply matches its job page; a Greenhouse embed matches by for+token
    assert.equal((await api.findJobForUrl(userId, `https://jobs.lever.co/a8co${t}/abc-${t}`))?.id, lever.id, "/apply stripped on jobs.url");
    assert.equal((await api.findJobForUrl(userId, `https://job-boards.greenhouse.io/embed/job_app?for=a8gh${t}&token=${t}`))?.id, gh.id, "greenhouse embed");
    assert.equal((await api.findJobForUrl(userId, `https://acme.example/careers?gh_jid=${t}`))?.id, gh.id, "company page gh_jid");
    // jobId from the extension wins, but only for the user's own jobs
    assert.equal((await api.findJobForUrl(userId, "https://somewhere.example/form", lever.id))?.id, lever.id);
    assert.equal(await api.findJobForUrl(userId, "https://somewhere.example/form", other.id), null, "someone else's / unlinked jobId ignored");
    // one submitted row per (user, job); a dry run doesn't count as applied
    const dry = await api.recordApplication(userId, { url: "https://somewhere.example/form", jobId: lever.id, title: "", company: "", status: "filled", dryRun: true, fields: [] });
    assert.equal(dry.jobId, lever.id);
    assert.equal((await api.appliedBefore(userId, "https://somewhere.example/form", lever.id)).appliedAt, null, "dry run is not an application");
    const s1 = await api.recordApplication(userId, { url: `https://jobs.lever.co/a8co${t}/abc-${t}/apply`, title: "", company: "", status: "submitted", fields: [] });
    const s2 = await api.recordApplication(userId, { url: `https://jobs.lever.co/a8co${t}/abc-${t}/apply`, title: "", company: "", status: "submitted", fields: [{ label: "x", value: "y", source: "user" }] });
    assert.equal(s2.id, s1.id);
    assert.ok(s2.duplicate);
    assert.equal((await db.select().from(A).where(and(eq(A.userId, userId), eq(A.jobId, lever.id), eq(A.status, "submitted")))).length, 1, "no duplicate submitted row");
    assert.ok((await api.appliedBefore(userId, `https://jobs.lever.co/a8co${t}/abc-${t}`)).appliedAt, "extension can warn: applied before");
    // an unknown page submitted with title+company becomes the user's private job
    const unknownUrl = `https://careers.a8-${t}.example/jobs/42`;
    const made = await api.recordApplication(userId, { url: unknownUrl, title: `Made Eng ${name}`, company: `A8 Test Co ${name} M`, status: "submitted", fields: [] });
    assert.ok(made.jobId, "private job created");
    const [madeRow] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, made.jobId!));
    assert.ok(madeRow.fingerprint.endsWith(`#u${userId}`));
    // queue: a dry-run / skipped attempt parks a job for RETRY_DAYS, then (or after a profile change) it comes back
    await db.update(schema.userJobs).set({ score: 95 }).where(and(eq(schema.userJobs.userId, userId), eq(schema.userJobs.jobId, gh.id)));
    const inQueue = async () => (await api.applyQueue(userId, 50)).some((q) => q.jobId === gh.id);
    assert.ok(await inQueue());
    const [att] = await db.insert(A).values({ userId, jobId: gh.id, method: "auto", status: "filled", dryRun: true }).returning();
    assert.ok(!(await inQueue()), "recent dry run parks it");
    await db.update(schema.profiles).set({ updatedAt: new Date(Date.now() + 1000) }).where(eq(schema.profiles.userId, userId));
    assert.ok(await inQueue(), "profile changed since: retry");
    await db.update(A).set({ createdAt: new Date(Date.now() + 5000) }).where(eq(A.id, att.id));
    assert.ok(!(await inQueue()));
    await db.update(A).set({ createdAt: new Date(Date.now() - (api.RETRY_DAYS + 1) * 86_400_000) }).where(eq(A.id, att.id));
    assert.ok(await inQueue(), "old dry run: retry");
    await db.update(A).set({ status: "submitted", dryRun: false }).where(eq(A.id, att.id));
    assert.ok(!(await inQueue()), "a real submit removes it for good");
  }

  // urlKey
  assert.equal(api.urlKey("https://jobs.lever.co/x/123/apply?lever-source=y"), "https://jobs.lever.co/x/123");
  console.log("ext api.check: ok");
} finally {
  await db.delete(schema.jobs).where(like(schema.jobs.company, `A8 Test Co ${name}%`));
  await db.delete(schema.users).where(eq(schema.users.id, userId));
  await sqlClient.end();
}
