/**
 * End-to-end in a real browser against the running app (no extension, so Run now runs on the server):
 * sign in → create a search → it starts with jobs from the index → Run now → View jobs → delete it.
 * Read-only on job boards; never applies or emails. Creates user test_e2e_web_*, deletes it after.
 *   npm run start   (another terminal)   then   npm run e2e:web   [BASE_URL=http://localhost:3100]
 */
process.env.AI_MOCK = "true";
import assert from "node:assert/strict";
import { like } from "drizzle-orm";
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
  await expect(page.getByText(/Search created/)).toBeVisible({ timeout: 30_000 });

  const row = page.locator("li", { hasText: name });
  await expect(row).toBeVisible();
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

  await page.goto(`${BASE}/searches`);
  await row.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(row).toHaveCount(0, { timeout: 15_000 });
  console.log("searches.e2e ok");
} finally {
  await browser.close();
  await db.delete(schema.users).where(like(schema.users.username, "test_e2e_web_%"));
  await sqlClient.end();
}
