/**
 * End-to-end: real /api/ext logic (real DB, AI_MOCK) behind a tiny HTTP server, the built extension loaded in Chromium.
 * Fills a local fixture form (and submits only that local fixture), then fills a real public Lever form WITHOUT submitting.
 *   node extension/build.mjs && npx tsx extension/test/e2e.ts [--real-url <application url>] [--offline]
 * --offline skips the parts that reach real sites (browser discovery, the public Lever form).
 */
process.env.AI_MOCK = "true";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { chromium } from "playwright";

const { db, schema, sqlClient } = await import("@/db");
const { createUser } = await import("@/lib/auth");
const { issueToken } = await import("@/lib/ext/auth");
const { BROWSER_UA } = await import("@/lib/sources/util");
{
  // The browser runs every server source except ATS web discovery (needs the server's search engine).
  const { BROWSER_SOURCES } = await import("../src/discovery");
  const { SOURCES } = await import("@/lib/sources");
  assert.deepEqual(BROWSER_SOURCES.map((s) => s.id), SOURCES.map((s) => s.id).filter((id) => id !== "ats-search"));
}
let dryRun = false;
const routes = {
  "GET /api/ext/me": (u: number) => ({ id: u, username: "e2e" }),
  "GET /api/ext/bundle": (u: number) => import("@/lib/ext/api").then(async (m) => ({ ...(await m.getBundle(u)), dryRun })),
  "GET /api/ext/applied": (u: number, _b: unknown, q: URLSearchParams) => import("@/lib/ext/api").then((m) => m.appliedBefore(u, q.get("url") ?? "", Number(q.get("jobId")) || null)),
  "POST /api/ext/pick-cv": (u: number, b: { title: string; description: string }) => import("@/lib/cv/pick").then((m) => m.pickCv(u, b)).then((pick) => ({ pick })),
  "POST /api/ext/answer": (u: number, b: unknown) => import("@/lib/ext/api").then(async (m) => ({ answers: await m.answerQuestions(u, m.answerInput.parse(b)) })),
  "POST /api/ext/cover-letter": (u: number, b: unknown) => import("@/lib/ext/api").then(async (m) => ({ text: await m.coverLetter(u, m.coverInput.parse(b).job) })),
  "POST /api/ext/answers": (u: number, b: unknown) => import("@/lib/ext/api").then(async (m) => ({ saved: await m.saveUserAnswers(u, m.answersInput.parse(b).pairs) })),
  "POST /api/ext/applications": (u: number, b: unknown) => import("@/lib/ext/api").then((m) => m.recordApplication(u, m.applicationInput.parse(b))),
  "POST /api/ext/queue-result": (u: number, b: unknown) => import("@/lib/ext/api").then((m) => m.recordQueueResult(u, m.queueResultInput.parse(b))),
  "GET /api/ext/queue": (u: number) => import("@/lib/ext/api").then((m) => m.applyQueue(u, 20)),
  "GET /api/ext/discover": (u: number) => import("@/lib/ext/api").then((m) => m.discoverTasks(u, true)),
  "POST /api/ext/discover": (u: number, b: unknown) => import("@/lib/ext/api").then((m) => m.ingestDiscovery(u, m.discoverInput.parse(b))),
} as Record<string, (u: number, body: never, query: URLSearchParams) => unknown>;
const offline = process.argv.includes("--offline");

const realUrl = process.argv.includes("--real-url") ? process.argv[process.argv.indexOf("--real-url") + 1] : "https://jobs.lever.co/viget/97ce124c-70d8-4678-abcd-fee80309f191/apply";
const ext = resolve("extension/dist");
const fixture = readFileSync(resolve("extension/test/fixture.html"), "utf8");
const hard = readFileSync(resolve("extension/test/hard.html"), "utf8");
// A company page that embeds the application form in an iframe (Greenhouse-on-Asana style).
const framed = `<!doctype html><title>Framed</title><script type="application/ld+json">{"@type":"JobPosting","title":"Framed Engineer","hiringOrganization":{"name":"Frame Co"}}</script><h1>Framed Engineer</h1><iframe src="/hard.html?single=1" style="width:900px;height:1400px"></iframe>`;
const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

const created = await createUser(`test_a8_${Date.now()}`, "password123");
assert.ok("id" in created);
const userId = created.id;
const token = await issueToken(userId);
await db
  .update(schema.profiles)
  .set({
    fullName: "Ada Lovelace",
    email: "ada@example.dev",
    phone: "+1 555 0100",
    location: "Austin, TX, United States",
    links: { linkedin: "https://linkedin.com/in/ada" },
    facts: { workAuthCountries: "United States", needsSponsorship: "No", gender: "Decline to self-identify", salaryExpectation: "$120k", willingToRelocate: "No", highestEducation: "BSc Computer Science", yearsExperience: "5", veteranStatus: "I am not a protected veteran" },
  })
  .where(eq(schema.profiles.userId, userId));
const [cv] = await db.insert(schema.cvs).values({ userId, label: "Engineering", targetRoles: "software engineer", filename: "ada-cv.pdf", mime: "application/pdf", content: pdf, keywords: ["software", "engineer"], isDefault: true }).returning();

const server = createServer(async (req, res) => {
  const path = (req.url ?? "").split("?")[0];
  if (path === "/fixture.html") return res.writeHead(200, { "content-type": "text/html" }).end(fixture);
  if (path === "/hard.html") return res.writeHead(200, { "content-type": "text/html" }).end(hard);
  if (path === "/framed.html") return res.writeHead(200, { "content-type": "text/html" }).end(framed);
  const auth = req.headers.authorization === `Bearer ${token}` ? userId : null;
  const send = (s: number, b: unknown, h: Record<string, string> = {}) => res.writeHead(s, { "content-type": "application/json", ...h }).end(JSON.stringify(b));
  if (!auth) return send(401, { error: "auth" });
  if (path === `/api/ext/cv/${cv.id}`) return res.writeHead(200, { "content-type": "application/pdf", "x-filename": "ada-cv.pdf" }).end(pdf);
  let body = "";
  for await (const c of req) body += c;
  const fn = routes[`${req.method} ${path}`];
  if (!fn) return send(404, { error: path });
  try {
    send(200, await fn(auth, (body ? JSON.parse(body) : undefined) as never, new URL(req.url ?? "/", "http://x").searchParams));
  } catch (err) {
    send(500, { error: String(err) });
  }
});
await new Promise<void>((r) => server.listen(0, r));
const port = (server.address() as { port: number }).port;
const base = `http://localhost:${port}`;
// Different origin from the server: the widget hides on Jobingo's own pages.
const site = `http://127.0.0.1:${port}`;

let queueJobId: number | null = null;
let maxJob: number | null = null;
const tmpJobs: number[] = [];
class Offline extends Error {}
const profileDir = mkdtempSync(join(tmpdir(), "jobingo-e2e-"));
const ctx = await chromium.launchPersistentContext(profileDir, {
  channel: "chromium",
  headless: true,
  // A real user's Chrome doesn't say "HeadlessChrome"; sites like Bayt 403 that UA.
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, `--user-agent=${BROWSER_UA}`],
});
try {
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  // ── connect: signed out, the Jobingo site hands over a token for its user; the extension then reports that user ──
  await sw.evaluate((server) => chrome.storage.local.set({ server, token: "", user: "" }), base);
  const sitePage = await ctx.newPage();
  await sitePage.goto(`${base}/fixture.html`);
  const hello = (want: (d: { signedIn: boolean; user: string }) => boolean) =>
    sitePage.evaluate(
      (src) =>
        new Promise<{ signedIn: boolean; user: string }>((res) => {
          const ok = new Function("d", `return (${src})(d)`) as (d: unknown) => boolean;
          addEventListener("message", (e) => e.data?.jobingo === "ext" && e.data.type === "hello" && ok(e.data) && res(e.data));
          postMessage({ jobingo: "page", type: "ping" }, location.origin);
        }),
      want.toString(),
    );
  assert.equal((await hello(() => true)).signedIn, false, "signed out at first");
  const connected = hello((d) => d.signedIn);
  await sitePage.evaluate((t) => postMessage({ jobingo: "page", type: "connect", token: t, user: "ada" }, location.origin), token);
  assert.equal((await connected).user, "ada");
  assert.equal(await sw.evaluate(() => chrome.storage.local.get("token").then((s) => s.token)), token);
  await sitePage.evaluate(() => postMessage({ jobingo: "page", type: "connect", token: "not-a-token", user: "eve" }, location.origin));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await sw.evaluate(() => chrome.storage.local.get("token").then((s) => s.token)), token, "malformed token ignored");
  await sitePage.close();
  console.log("connect: the site signs the extension in for its user");

  // â”€â”€ fixture â”€â”€
  const page = await ctx.newPage();
  await page.goto(`${site}/fixture.html?job=1`);
  await page.locator("#jobingo-widget-host").waitFor({ state: "attached" });
  await page.locator("#jobingo-widget-host button#f").click();
  await page.locator("#jobingo-widget-host #m").filter({ hasText: /Filled/ }).waitFor({ timeout: 15_000 });
  const status = await page.locator("#jobingo-widget-host #m").textContent();
  const v = (sel: string) => page.locator(sel).inputValue();
  assert.equal(await v("#first_name"), "Ada");
  assert.equal(await v("#last_name"), "Lovelace");
  assert.equal(await v("#email"), "ada@example.dev");
  assert.equal(await v("#phone"), "+1 555 0100");
  assert.equal(await v("[name=urls\\[LinkedIn\\]]"), "https://linkedin.com/in/ada");
  assert.equal(await v("#auth"), "yes");
  assert.equal(await page.locator("input[name=sponsor][value=no]").isChecked(), true);
  assert.equal(await v("#gender"), "decline");
  assert.equal(await v("#why"), "mock answer", "unknown textarea answered via /answer (AI mock)");
  assert.equal(await v("#color"), "mock answer");
  assert.equal(await page.locator("#react").inputValue(), "Ada Lovelace");
  assert.equal(await page.evaluate(() => (window as unknown as { reactSeen: string }).reactSeen), "Ada Lovelace", "React-style listener saw the value");
  assert.equal(await page.evaluate(() => (document.getElementById("resume") as HTMLInputElement).files?.[0]?.name), "ada-cv.pdf");
  assert.equal(await v("#untouched"), "already typed", "never overwrites what the user typed");
  console.log(`fixture: ${status}`);

  // The user edits an answer, then submits the local fixture â†’ learned + recorded.
  await page.fill("#color", "Blue");
  await page.click("#submit");
  for (let i = 0; i < 50; i++) {
    const rows = await db.select().from(schema.applications).where(eq(schema.applications.userId, userId));
    if (rows.length) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const learned = await db.select().from(schema.answers).where(eq(schema.answers.userId, userId));
  assert.equal(learned.find((a) => a.question.startsWith("Favorite color"))?.answer, "Blue");
  assert.equal(learned.find((a) => a.question.startsWith("Favorite color"))?.source, "user");
  assert.equal(learned.find((a) => a.question.startsWith("Why do you want"))?.source, "ai", "an AI answer the user left alone is not learned as theirs");
  const [app] = await db.select().from(schema.applications).where(eq(schema.applications.userId, userId));
  assert.equal(app.method, "extension");
  assert.equal(app.cvId, cv.id);
  console.log("fixture: submit learned answers + recorded application");

  // â”€â”€ apply queue: popup "Open and fill" opens the top match in a background tab and fills it â”€â”€
  const { upsertJobs, linkUserJobs } = await import("@/lib/sources/store");
  const [qJob] = await upsertJobs([{ source: "e2e", url: `${site}/fixture.html?job=${Date.now()}`, title: "Queue Test Engineer", company: "E2E Queue Co" }]);
  queueJobId = qJob.id;
  await linkUserJobs(userId, null, [qJob.id]);
  await db.update(schema.userJobs).set({ score: 95 }).where(eq(schema.userJobs.jobId, qJob.id));
  const extId = new URL(sw.url()).host;
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  const tabOpened = ctx.waitForEvent("page", (p) => p.url().includes(`job=`));
  await popup.locator("#n").selectOption("3");
  await popup.locator("#queue").click();
  await popup.locator("#msg").filter({ hasText: /Opened 1/ }).waitFor({ timeout: 15_000 });
  const qTab = await tabOpened;
  await qTab.waitForFunction(() => (document.getElementById("email") as HTMLInputElement | null)?.value === "ada@example.dev", null, { timeout: 20_000 });
  assert.equal(await qTab.locator("#first_name").inputValue(), "Ada");
  await popup.locator("#queue").click();
  await popup.locator("#msg").filter({ hasText: /No new matches/ }).waitFor({ timeout: 15_000 });
  console.log("queue: opened top match in a background tab and filled it; second click doesn't reopen it");

  // ── apply all: one tab at a time; closing or submitting a tab opens the next ──
  const setSetting = (patch: Record<string, unknown>) => sw.evaluate((p) => chrome.storage.local.get("settings").then((s) => chrome.storage.local.set({ settings: { ...(s.settings ?? {}), ...p } })), patch);
  await setSetting({ pauseBeforeSubmit: false });
  const jobs = [1, 2].map((n) => ({ jobId: qJob.id, url: `${site}/fixture.html?all=${n}` }));
  const first = ctx.waitForEvent("page", (p) => p.url().includes("all=1"));
  await popup.evaluate((j) => chrome.runtime.sendMessage({ type: "applyAll", jobs: j }), jobs);
  const t1 = await first;
  await t1.waitForFunction(() => (document.getElementById("email") as HTMLInputElement | null)?.value === "ada@example.dev", null, { timeout: 20_000 });
  assert.equal(ctx.pages().some((p) => p.url().includes("all=2")), false, "second job waits for the first");
  const second = ctx.waitForEvent("page", (p) => p.url().includes("all=2"));
  await t1.close();
  const t2 = await second;
  await t2.waitForFunction(() => (document.getElementById("email") as HTMLInputElement | null)?.value === "ada@example.dev", null, { timeout: 20_000 });
  await t2.waitForEvent("close", { timeout: 30_000 }); // fills, submits and closes on its own
  for (let i = 0; i < 50 && Object.keys(await sw.evaluate(() => chrome.storage.local.get("applyQueue"))).length; i++) await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(await sw.evaluate(() => chrome.storage.local.get("applyQueue")), {}, "queue cleared after the last job");
  console.log("apply all: opened jobs one by one, closed tab skipped, submitted on its own and moved on");
  const linkedApp = (await db.select().from(schema.applications).where(and(eq(schema.applications.userId, userId), eq(schema.applications.jobId, qJob.id))))[0];
  assert.equal(linkedApp?.status, "submitted", "application recorded against the queue's job (jobId passed through)");

  // A job applied to once is never auto-applied again: the next flows each get a job of their own.
  const freshJob = async (tag: string) => {
    const [j] = await upsertJobs([{ source: "e2e", url: `${site}/fixture.html?${tag}=${Date.now()}`, title: `${tag} Engineer`, company: "E2E Queue Co" }]);
    tmpJobs.push(j.id);
    await linkUserJobs(userId, null, [j.id]);
    return j.id;
  };
  const again = ctx.waitForEvent("page", (p) => p.url().includes("again=1"));
  await popup.evaluate((j) => chrome.runtime.sendMessage({ type: "applyAll", jobs: j }), [{ jobId: qJob.id, url: `${site}/fixture.html?again=1` }]);
  await (await again).waitForEvent("close", { timeout: 30_000 });
  assert.equal((await db.select().from(schema.applications).where(and(eq(schema.applications.userId, userId), eq(schema.applications.jobId, qJob.id)))).length, 1, "already applied: skipped, no second application");
  console.log("apply all: a job already applied to is skipped");

  // DRY_RUN on the server: Auto apply all fills everything, says it would submit, and never clicks Submit.
  dryRun = true;
  const dryTab = ctx.waitForEvent("page", (p) => p.url().includes("dry=1"));
  await popup.evaluate((j) => chrome.runtime.sendMessage({ type: "applyAll", jobs: j }), [{ jobId: await freshJob("dryjob"), url: `${site}/fixture.html?dry=1` }]);
  const td = await dryTab;
  await td.locator("#jobingo-auto").filter({ hasText: /dry run: would submit/ }).waitFor({ timeout: 30_000 });
  assert.equal(await td.title(), "Fixture application", "dry run never submits");
  await td.waitForEvent("close", { timeout: 20_000 });
  const dryRow = (await db.select().from(schema.applications).where(eq(schema.applications.userId, userId))).find((a) => a.url?.includes("dry=1"));
  assert.equal(dryRow?.status, "filled");
  assert.equal(dryRow?.dryRun, true);
  dryRun = false;
  console.log("apply all: dry run stops before Submit and records a dry-run fill");

  // Pause before submit (default on): the answers and a countdown show first, and Cancel stops the click.
  await setSetting({ pauseBeforeSubmit: true });
  const pauseTab = ctx.waitForEvent("page", (p) => p.url().includes("pause=1"));
  await popup.evaluate((j) => chrome.runtime.sendMessage({ type: "applyAll", jobs: j }), [{ jobId: await freshJob("pausejob"), url: `${site}/fixture.html?pause=1` }]);
  const tp = await pauseTab;
  await tp.locator("#jobingo-auto").filter({ hasText: /submitting in \d+s/ }).waitFor({ timeout: 30_000 });
  assert.ok(await tp.locator("#jobingo-auto li", { hasText: "Email: ada@example.dev" }).count(), "countdown lists the filled answers");
  await tp.locator("#jobingo-cancel").click();
  await tp.waitForTimeout(12_000);
  assert.equal(await tp.title(), "Fixture application", "cancelled: not submitted");
  await tp.locator("#jobingo-auto").filter({ hasText: /paused/ }).waitFor();
  const closedP = tp.waitForEvent("close", { timeout: 20_000 });
  await tp.click("#submit");
  await closedP;
  await setSetting({ pauseBeforeSubmit: false });
  console.log("apply all: pause before submit lists answers, Cancel holds the form, the person submits");

  // Stop: the popup's button clears the queue, so closing the open tab doesn't open the next job.
  const stopJobs = [1, 2].map((n) => ({ jobId: qJob.id, url: `${site}/fixture.html?stop=${n}` }));
  const s1 = ctx.waitForEvent("page", (p) => p.url().includes("stop=1"));
  await popup.evaluate((j) => chrome.runtime.sendMessage({ type: "applyAll", jobs: j }), stopJobs);
  const st1 = await s1;
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "applyStop" }));
  assert.deepEqual(await sw.evaluate(() => chrome.storage.local.get("applyQueue")), {}, "stop clears the queue");
  await st1.close();
  await new Promise((r) => setTimeout(r, 3000));
  assert.equal(ctx.pages().some((p) => p.url().includes("stop=2")), false, "no more tabs after stop");
  console.log("apply all: stop clears the queue and no further tabs open");

  // A question the bank has never seen: it stops and asks, then carries on with the answer and learns it.
  const askTab = ctx.waitForEvent("page", (p) => p.url().includes("ask=1"));
  await popup.evaluate((j) => chrome.runtime.sendMessage({ type: "applyAll", jobs: j }), [{ jobId: await freshJob("askjob"), url: `${site}/fixture.html?ask=1` }]);
  const t3 = await askTab;
  await t3.locator("#jobingo-auto").filter({ hasText: /needs your answer.*Kubernetes/ }).waitFor({ timeout: 30_000 });
  assert.equal(await t3.evaluate(() => document.title), "Fixture application", "not submitted while a question is unanswered");
  const closed3 = t3.waitForEvent("close", { timeout: 30_000 });
  await t3.fill("#k8s", "7");
  await closed3;
  const kAnswer = (await db.select().from(schema.answers).where(eq(schema.answers.userId, userId))).find((a) => a.question.startsWith("Years of Kubernetes"));
  assert.equal(kAnswer?.answer, "7");
  console.log("apply all: asked the new question, then submitted and learned it");

  // A multi-step form is skipped at once and parked under "Needs attention" with the reason; the job that was submitted is "applied".
  const [mJob] = await upsertJobs([{ source: "e2e", url: `${site}/fixture.html?multi=1&j=${Date.now()}`, title: "Multi Step Engineer", company: "E2E Multi Co" }]);
  await linkUserJobs(userId, null, [mJob.id]);
  const multiTab = ctx.waitForEvent("page", (p) => p.url().includes("multi=1"));
  await popup.evaluate((j) => chrome.runtime.sendMessage({ type: "applyAll", jobs: j }), [{ jobId: mJob.id, url: `${site}/fixture.html?multi=1` }]);
  const t4 = await multiTab;
  await t4.waitForEvent("close", { timeout: 30_000 });
  const mine = (id: number) => db.select().from(schema.userJobs).where(and(eq(schema.userJobs.userId, userId), eq(schema.userJobs.jobId, id))).then((r) => r[0]);
  for (let i = 0; i < 50 && (await mine(mJob.id)).status === "new"; i++) await new Promise((r) => setTimeout(r, 200)); // the report races the tab closing
  const mRow = await mine(mJob.id);
  assert.equal(mRow.status, "attention");
  assert.match(mRow.notes, /multi-step/);
  assert.equal((await mine(qJob.id)).status, "applied");
  await db.delete(schema.jobs).where(eq(schema.jobs.id, mJob.id));
  console.log("apply all: multi-step form skipped to Needs attention, submitted job marked applied");

  // ── hard fixture: per-country work authorization, every profile fact, never-guessed fields ──
  const fillHard = async (url: string) => {
    const h = await ctx.newPage();
    await h.goto(url);
    await h.locator("#jobingo-widget-host").waitFor({ state: "attached" });
    await h.locator("#jobingo-widget-host button#f").click();
    await h.locator("#jobingo-widget-host #m").filter({ hasText: /Filled/ }).waitFor({ timeout: 30_000 });
    return h;
  };
  const sel = (p: import("playwright").Page | import("playwright").Frame, s: string) => p.locator(s).evaluate((e: HTMLSelectElement) => (e.selectedIndex > 0 ? e.options[e.selectedIndex].text : ""));
  {
    const h = await fillHard(`${site}/hard.html?single=1`);
    assert.equal(await sel(h, "#usauth"), "Yes", "US-authorized user: Yes to the US question");
    assert.ok(await h.locator("input[name=sp][value=n]").isChecked(), "no sponsorship needed");
    assert.equal(await sel(h, "#country"), "USA", "country alias");
    assert.equal(await sel(h, "#cc"), "United States (+1)", "phone country code");
    assert.equal(await h.inputValue("#salary"), "$120k", "salaryExpectation fact used");
    assert.ok(await h.locator("input[name=reloc][value=n]").isChecked(), "willingToRelocate fact used");
    assert.equal(await sel(h, "#yoe"), "5-10 years", "years range");
    assert.equal(await sel(h, "#edu"), "Bachelor's Degree", "highestEducation fact used");
    assert.equal(await sel(h, "#vet"), "I am not a protected veteran", "veteranStatus fact used");
    assert.equal(await sel(h, "#dis"), "I do not want to answer", "EEO decline");
    assert.equal(await h.inputValue("#ref"), "", "referral name left alone");
    assert.equal(await h.inputValue("#tw"), "", "no Twitter link: left empty, never guessed");
    assert.equal(await h.inputValue("#comm"), "mock answer", "communication question is not a phone field");
    assert.match(await h.inputValue("#cover"), /^Dear QA Fixture Co team/, "tailored cover letter in the text box");
    assert.match(await h.locator("#clfile").evaluate((e: HTMLInputElement) => e.files?.[0]?.name ?? ""), /^Cover letter - QA Fixture Co\.txt$/, "and as a file");
    assert.equal(await h.locator("#consent").isChecked(), false, "consent never ticked for you");
    assert.equal(await h.locator("#rg [aria-checked=true]").textContent(), "No", "role=radio buttons are a radio group (US-only user, Canada question)");
    assert.equal(await h.locator("#pressed [aria-pressed=true]").count(), 1, "aria-pressed Yes/No buttons answered");
    assert.equal(await h.locator("#consent").evaluate((e) => (e.closest("label") as HTMLElement).dataset.jobingo), "missing", "required consent marked amber");
    console.log(`hard fixture (US profile): ${await h.locator("#jobingo-widget-host #m").textContent()}`);
    await h.close();
  }
  {
    // Same form, a Pakistan-only profile: No to the US, needs sponsorship, Other for country.
    await db.update(schema.profiles).set({ location: "Lahore, Pakistan", facts: { workAuthCountries: "Pakistan", needsSponsorship: "Yes" } }).where(eq(schema.profiles.userId, userId));
    const h = await fillHard(`${site}/hard.html?single=1&pk=1`);
    assert.equal(await sel(h, "#usauth"), "No", "PK-only user: No to the US question");
    assert.ok(await h.locator("input[name=sp][value=y]").isChecked(), "needs sponsorship");
    assert.equal(await sel(h, "#country"), "Other");
    await h.close();
  }
  {
    // The form lives in an iframe: the widget's Fill reaches it and counts its fields.
    const h = await fillHard(`${site}/framed.html`);
    const frame = h.frames().find((f) => f.url().includes("hard.html"))!;
    assert.equal(await frame.inputValue("#email"), "ada@example.dev", "iframe form filled");
    assert.match((await h.locator("#jobingo-widget-host #m").textContent()) ?? "", /Filled ([1-9]\d*) fields/);
    await h.close();
  }
  console.log("hard fixture: country-aware answers, profile facts, iframe fill");

  if (offline) throw new Offline();
  // â”€â”€ discovery: popup "Find jobs now" fetches the search from this browser and posts the jobs back â”€â”€
  [{ maxJob }] = await db.select({ maxJob: sql<number>`coalesce(max(${schema.jobs.id}), 0)::int` }).from(schema.jobs);
  const [search] = await db.insert(schema.searches).values({ userId, name: "e2e", keywords: "software engineer", remoteOnly: true, sources: ["remotive", "linkedin", "himalayas"] }).returning();
  // Pakistan: Bayt blocks server fetches but serves a real browser; Indeed goes to pk.indeed.com.
  const [pk] = await db.insert(schema.searches).values({ userId, name: "e2e-pk", keywords: "software engineer", location: "Lahore", sources: ["bayt", "indeed"] }).returning();
  await popup.locator("#discover").click();
  await popup.locator("#msg").filter({ hasText: /^Ran 2 search/ }).waitFor({ timeout: 300_000 });
  const [pkRan] = await db.select().from(schema.searches).where(eq(schema.searches.id, pk.id));
  console.log(`discover pk: ${pkRan.lastResult}`);
  assert.match(pkRan.lastResult ?? "", /bayt \d+/, "Bayt jobs fetched from the browser");
  const [ran] = await db.select().from(schema.searches).where(eq(schema.searches.id, search.id));
  const linked = await db.select().from(schema.userJobs).where(and(eq(schema.userJobs.userId, userId), eq(schema.userJobs.searchId, search.id)));
  console.log(`discover: ${await popup.locator("#msg").textContent()} | ${ran.lastResult}`);
  assert.ok(ran.lastRunAt, "search marked run");
  assert.ok(linked.length > 0, "jobs found in the browser were stored and linked");

  // â”€â”€ real public form, fill only â”€â”€
  const real = await ctx.newPage();
  await real.goto(realUrl, { waitUntil: "networkidle" });
  await real.waitForTimeout(1500); // SPA hydration can re-mount the widget
  await real.locator("#jobingo-widget-host").waitFor({ state: "attached", timeout: 20_000 });
  await real.locator("#jobingo-widget-host button#f").click();
  await real.locator("#jobingo-widget-host #m").filter({ hasText: /Filled|Sign in|Already/ }).waitFor({ timeout: 120_000 }).catch(async (e) => { console.log("widget says:", await real.locator("#jobingo-widget-host #m").textContent()); throw e; });
  const realStatus = await real.locator("#jobingo-widget-host #m").textContent();
  const values = await real.evaluate(() =>
    [...document.querySelectorAll<HTMLInputElement>("[data-jobingo=filled]")].map((e) => `${e.name || e.id}=${e.type === "file" ? e.files?.[0]?.name : e.value || e.closest("[class*=control]")?.querySelector("[class*=single-value]")?.textContent || ""}`),
  );
  const missing = await real.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-jobingo=missing]")].map((e) => e.getAttribute("name") || e.id || e.tagName));
  console.log(`real (${realUrl}): ${realStatus}\n  ${values.join("\n  ")}\n  missing: ${missing.join(", ")}`);
  assert.ok(values.some((s) => s.includes("ada@example.dev")), "email filled on real form");
  assert.ok(values.some((s) => s.includes("Ada Lovelace") || s.includes("Ada")), "name filled on real form");
  // Greenhouse swaps the file input for a filename chip after upload, so check the page too.
  const cvShown = values.some((s) => s.includes("ada-cv.pdf")) || (await real.locator("body").innerText()).includes("ada-cv.pdf");
  assert.ok(cvShown, "CV attached on real form");
  console.log("e2e: ok (real form NOT submitted)");
} catch (err) {
  if (!(err instanceof Offline)) throw err;
  console.log("e2e: ok (offline: discovery and the real form skipped)");
} finally {
  await ctx.close();
  server.close();
  rmSync(profileDir, { recursive: true, force: true });
  if (queueJobId) await db.delete(schema.jobs).where(eq(schema.jobs.id, queueJobId));
  for (const id of tmpJobs) await db.delete(schema.jobs).where(eq(schema.jobs.id, id));
  // Jobs the browser discovery added for this test user only: real postings nobody else has, so don't leave them in the pool.
  if (maxJob != null)
    await db.delete(schema.jobs).where(
      sql`${schema.jobs.id} > ${maxJob} and exists (select 1 from ${schema.userJobs} uj where uj."jobId" = ${schema.jobs.id} and uj."userId" = ${userId}) and not exists (select 1 from ${schema.userJobs} uj where uj."jobId" = ${schema.jobs.id} and uj."userId" <> ${userId})`,
    );
  await db.delete(schema.users).where(eq(schema.users.id, userId));
  await sqlClient.end();
}
