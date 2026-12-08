/**
 * The website and the built extension together: signing in on the site connects the extension to that account by
 * itself (also when it was on another account), and a run started anywhere in the extension shows live on Searches.
 *   node extension/build.mjs && npm run start   (another terminal)   then   npx tsx e2e/ext-connect.e2e.ts
 * Needs BASE_URL to be the extension's built-in home (http://localhost:3100). Creates test_e2e_conn_*, deletes it after.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { like } from "drizzle-orm";
import { chromium, expect } from "playwright/test";

// Runs inside the extension's service worker (sw.evaluate); only storage is used.
declare const chrome: { storage: { local: { get(k: string[]): Promise<Record<string, unknown>>; set(v: object): Promise<void> } } };

const { db, schema, sqlClient } = await import("@/db");
const { createUser } = await import("@/lib/auth");

const BASE = "http://localhost:3100";
const username = `test_e2e_conn_${Date.now()}`;
const created = await createUser(username, "password123");
assert.ok("id" in created);
const name = `Conn search ${Date.now()}`;
await db.insert(schema.searches).values({ userId: created.id, name, keywords: "zeta conn" });
const ext = resolve("extension/dist");
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "jobingo-conn-")), {
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
try {
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const stored = () => sw.evaluate(() => chrome.storage.local.get(["token", "user", "server"]));
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));

  // Never signed in to the extension: the site connects it.
  await page.goto(`${BASE}/searches`);
  await expect(page.getByText("Extension connected")).toBeVisible({ timeout: 15_000 });
  const s1 = await stored();
  assert.equal(s1.user, username);
  assert.match(String(s1.token), /^jbg_/);
  console.log("connect: signed in on the site → extension connected to the same account");

  // Extension on another account: the site switches it over.
  await sw.evaluate(() => chrome.storage.local.set({ user: "someone_else" }));
  await page.reload();
  await expect(page.getByText("Extension connected")).toBeVisible({ timeout: 15_000 });
  assert.equal((await stored()).user, username);
  console.log("connect: extension on another account → switched to the site's account");

  // A run started from the popup (or in the background) shows on the search's row, then the page refreshes.
  const row = page.locator("li", { hasText: name });
  await sw.evaluate((search) => chrome.storage.local.set({ discoverProgress: { running: true, search, done: 3, total: 10, found: 5, newJobs: 0, at: Date.now() } }), `${name} (1/1)`);
  await expect(row.getByText(/3\/10 boards · 5 jobs found/)).toBeVisible({ timeout: 10_000 });
  await expect(row.getByRole("button", { name: "Searching…" })).toBeDisabled();
  await sw.evaluate(() => chrome.storage.local.set({ discoverProgress: { running: false, at: Date.now() } }));
  await expect(row.getByRole("button", { name: "Run now" })).toBeEnabled({ timeout: 10_000 });
  console.log("progress: a popup-started run shows live on Searches");
  console.log("ext-connect.e2e ok");
} finally {
  await ctx.close();
  await db.delete(schema.users).where(like(schema.users.username, "test_e2e_conn_%"));
  await sqlClient.end();
}
