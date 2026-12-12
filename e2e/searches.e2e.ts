/**
 * End-to-end in a real browser against the running app (no extension, so Run now runs on the server):
 * sign in → create a search → it starts with jobs from the index → Run now → View jobs → delete it.
 * Read-only on job boards; never applies or emails. Creates user test_e2e_web_*, deletes it after.
 *   npm run start   (another terminal)   then   npm run e2e:web   [BASE_URL=http://localhost:3100]
 */
process.env.AI_MOCK = "true";
import assert from "node:assert/strict";
import { and, eq, inArray, isNull, like } from "drizzle-orm";
import { chromium, expect } from "playwright/test";

const { db, schema, sqlClient } = await import("@/db");
const { createUser } = await import("@/lib/auth");

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const username = `test_e2e_web_${Date.now()}`;
const password = "password123";
assert.ok("id" in (await createUser(username, password)));
const browser = await chromium.launch({ headless: !process.argv.includes("--headed") });
try {
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));

  await page.goto(`${BASE}/searches`);
  const name = `E2E software ${Date.now()}`;
  await page.getByLabel("Name").first().fill(name);
  await page.getByLabel("Keywords").first().fill("software engineer, web developer");
  await page.getByRole("button", { name: "Create search" }).click();

  // The first search replaces the inline form with the list (later ones use the New search popup).
  const row = page.locator("li", { hasText: name });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.getByText("Last run: never")).toBeVisible();
  const view = row.getByRole("link", { name: /View \d+ jobs/ });
  const seeded = Number((await view.innerText()).match(/\d+/)![0]);
  console.log(`seeded from the index: ${seeded} jobs`);

  await row.getByRole("button", { name: "Run now" }).click();
  await expect(row.getByText(/Last run: (?!never)/)).toBeVisible({ timeout: 150_000 });
  const after = Number((await view.innerText()).match(/\d+/)![0]);
  console.log(`after Run now: ${after} jobs · ${(await row.getByText(/Last run:/).innerText()).slice(0, 140)}`);
  assert.ok(after >= seeded, "a run never loses jobs");
  assert.ok(after > 0, "software engineer in Pakistan finds something");

  await view.click();
  await page.waitForURL(/\/jobs\?search=\d+/);
  await expect(page.locator("tbody tr").first()).toBeVisible();
  console.log(`jobs page rows: ${await page.locator("tbody tr").count()}`);
  const jobsUrl = page.url();

  // Filter: "No senior / lead" leaves no senior titles.
  await page.getByLabel("Seniority").selectOption("entry");
  await page.getByRole("button", { name: "Filter" }).click();
  await page.waitForURL(/level=entry/);
  for (const t of await page.locator("tbody tr td:nth-child(3) a").allInnerTexts()) assert.ok(!/(senior|sr|lead|principal|staff|head|director|manager)/i.test(t), `senior row left: ${t}`);
  console.log("filter: no senior rows with level=entry");
  await page.goto(jobsUrl);

  // Hide one row: it leaves the list, shows under Hidden, and Restore brings it back.
  const first = page.locator("tbody tr").first();
  const title = await first.locator("td:nth-child(3) a").innerText();
  const id = await first.locator('input[form="bulk"][name="jobId"]').getAttribute("value");
  const byId = page.locator("tbody tr", { has: page.locator(`input[form="bulk"][name="jobId"][value="${id}"]`) });
  await first.getByRole("button", { name: `Remove ${title}` }).click();
  await expect(byId).toHaveCount(0, { timeout: 15_000 });
  await page.goto(`${jobsUrl}&status=hidden`);
  await byId.getByRole("button", { name: `Restore ${title}` }).click();
  await expect(byId).toHaveCount(0, { timeout: 15_000 });
  await page.goto(jobsUrl);
  await expect(byId).toHaveCount(1);
  console.log("hide/restore: one row");

  // Status dropdown: Applied, then "Got a response" under All applied.
  await page.goto(jobsUrl);
  await page.locator("tbody tr").first().getByLabel("Status").selectOption("applied");
  await page.waitForLoadState("networkidle");
  await page.goto(`${jobsUrl}&status=tracked`);
  const tracked = page.locator("tbody tr").first();
  await expect(tracked.getByLabel("Status")).toHaveValue("applied", { timeout: 15_000 });
  await tracked.getByLabel("Status").selectOption("responded");
  await expect.poll(async () => (await page.reload(), await page.locator("tbody tr").first().getByLabel("Status").inputValue()), { timeout: 15_000 }).toBe("responded");
  console.log("status: applied → got a response, listed under All applied");

  // Bulk hide everything on the page.
  await page.goto(jobsUrl);
  const pageIds = await page.locator('input[form="bulk"][name="jobId"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  await page.getByLabel("Select all jobs on this page").check();
  await page.locator("#bulk").getByRole("button", { name: "Remove ticked" }).click();
  await expect(page.locator(`input[form="bulk"][name="jobId"][value="${pageIds[0]}"]`)).toHaveCount(0, { timeout: 15_000 });
  const still = await page.locator('input[form="bulk"][name="jobId"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  assert.equal(still.filter((x) => pageIds.includes(x)).length, 0, "every ticked job hidden");
  console.log(`bulk hide: ${pageIds.length} ticked jobs hidden`);

  // Experience + city: a fresher in Karachi (or remote) never gets senior or Lahore jobs.
  const { misfit } = await import("@/lib/scoring/rules");
  await page.goto(`${BASE}/searches`);
  await row.getByText("Edit").click();
  await row.getByLabel("Location").fill("Karachi");
  await row.locator(`select[name="remote"]`).selectOption("include");
  await row.locator(`select[name="experience"]`).selectOption("none");
  await row.getByRole("button", { name: "Save changes" }).click();
  await expect(row.getByText(/Search updated/)).toBeVisible({ timeout: 30_000 });
  const lastRun = async () => (await db.select({ at: schema.searches.lastRunAt }).from(schema.searches).where(like(schema.searches.name, name)))[0].at?.getTime();
  const before = await lastRun();
  await row.getByRole("button", { name: "Run now" }).click();
  await expect.poll(lastRun, { timeout: 150_000 }).not.toBe(before);
  const [s] = await db.select().from(schema.searches).where(like(schema.searches.name, name));
  const linked = await db
    .select({ title: schema.jobs.title, description: schema.jobs.description, location: schema.jobs.location, remote: schema.jobs.remote, status: schema.userJobs.status })
    .from(schema.userJobs)
    .innerJoin(schema.jobs, eq(schema.jobs.id, schema.userJobs.jobId))
    .where(eq(schema.userJobs.searchId, s.id));
  const bad = linked.filter((j) => j.status === "new" && misfit(j, s));
  assert.equal(bad.length, 0, `misfits linked: ${bad.map((b) => `${b.title} @ ${b.location}`).join("; ")}`);
  console.log(`fresher in Karachi or remote: ${linked.filter((j) => j.status === "new").length} new jobs, all fit (${s.experience}, ${s.location}, +remote ${s.includeRemote})`);

  await page.goto(`${BASE}/searches`);
  // Jobs page → Remove jobs: pick the search, keep the search itself, every non-applied job of it goes.
  const ofSearch = () => db.select({ id: schema.userJobs.jobId, status: schema.userJobs.status }).from(schema.userJobs).where(eq(schema.userJobs.searchId, s.id));
  await db.update(schema.userJobs).set({ status: "applied" }).where(inArray(schema.userJobs.jobId, (await ofSearch()).slice(0, 1).map((r) => r.id)));
  await page.goto(`${BASE}/jobs`);
  await page.getByRole("button", { name: "Remove jobs" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Jobs from search").selectOption(String(s.id));
  await expect(dlg.getByText(/will be removed from/)).toBeVisible({ timeout: 15_000 });
  await dlg.getByLabel(/Also delete the search/).uncheck();
  await dlg.getByRole("button", { name: /^Remove \d+/ }).click();
  await expect(page.getByText(/^Removed \d+ jobs?$/)).toBeVisible({ timeout: 15_000 });
  const kept = await ofSearch();
  assert.ok(kept.length >= 1 && kept.every((r) => r.status === "applied"), `only applied left: ${JSON.stringify(kept)}`);
  assert.equal((await db.select().from(schema.searches).where(eq(schema.searches.id, s.id))).length, 1, "search kept");
  console.log(`remove jobs popup: search's jobs removed, ${kept.length} applied kept, search kept`);
  // Again with "also remove the ones I applied to": nothing of the search is left.
  await page.getByRole("button", { name: "Remove jobs" }).click();
  await dlg.getByLabel("Jobs from search").selectOption(String(s.id));
  await dlg.getByLabel(/Also remove the \d+ I applied to/).check();
  await dlg.getByLabel(/Also delete the search/).uncheck();
  await expect(dlg.getByRole("button", { name: `Remove ${kept.length}` })).toBeEnabled();
  await dlg.getByRole("button", { name: `Remove ${kept.length}` }).click();
  await expect.poll(async () => (await ofSearch()).length, { timeout: 15_000 }).toBe(0);
  console.log("remove jobs popup with applied ticked: search emptied");

  await page.goto(`${BASE}/searches`);
  const untouched = (await db.select({ id: schema.userJobs.jobId }).from(schema.userJobs).where(and(eq(schema.userJobs.searchId, s.id), eq(schema.userJobs.status, "new")))).map((r) => r.id);
  await row.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByLabel(/Also remove the jobs it found/).check();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(row).toHaveCount(0, { timeout: 15_000 });
  if (untouched.length) {
    // Removed, or re-linked under another search that also matches; never left orphaned.
    const left = await db
      .select({ id: schema.userJobs.jobId })
      .from(schema.userJobs)
      .where(and(eq(schema.userJobs.userId, s.userId), inArray(schema.userJobs.jobId, untouched), isNull(schema.userJobs.searchId)));
    assert.equal(left.length, 0, "ticked: the search's untouched jobs removed");
  }
  console.log(`delete with "also remove": ${untouched.length} untouched jobs removed`);
  console.log("searches.e2e ok");
} finally {
  await browser.close();
  await db.delete(schema.users).where(like(schema.users.username, "test_e2e_web_%"));
  await sqlClient.end();
}
