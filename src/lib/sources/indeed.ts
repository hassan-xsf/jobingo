import { env } from "@/lib/env";
import { BROWSER_UA, webSearch } from "@/lib/search";
import { CHALLENGE, indeedHost, indeedSearchUrl, PAGES, parseIndeedSearchHtml, parseIndeedSearchResults } from "./indeed-parse";
import type { JobSource, RawJob, SourceQuery } from "./types";
import { matchesQuery, pLimit } from "./util";

export * from "./indeed-parse";

/** At most 2 Chromiums for Indeed at once, however many searches run in parallel. */
const browserSlot = pLimit(2);

/**
 * Indeed. A plain fetch gets Cloudflare's 403, so:
 *  (a) a real Chromium (Playwright) loads the search page and we read the embedded job-card JSON;
 *  (b) if Indeed shows a security check / captcha we do NOT solve it: we fall back to a web search
 *      (`site:indeed.com/viewjob ...`) and build cards from result titles + snippets.
 * Never logs in.
 */

/** (a) Real browser. Returns null when Indeed shows a challenge. */
async function browserSearch(q: SourceQuery): Promise<RawJob[] | null> {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: env.PLAYWRIGHT_HEADLESS });
  try {
    const ctx = await browser.newContext({ userAgent: BROWSER_UA, viewport: { width: 1366, height: 860 }, locale: "en-US" });
    const page = await ctx.newPage();
    const jobs: RawJob[] = [];
    for (let i = 0; i < PAGES && jobs.length < q.limit; i++) {
      if (i) await page.waitForTimeout(2500);
      const res = await page.goto(indeedSearchUrl(q, i * 10), { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForTimeout(2000);
      if (res?.status() === 403 || CHALLENGE.test(await page.title())) return i ? jobs : null;
      const cards = parseIndeedSearchHtml(await page.content(), indeedHost(q.location));
      if (!cards.length) break;
      jobs.push(...cards.filter((c) => !jobs.some((j) => j.externalId === c.externalId)));
    }
    return jobs;
  } finally {
    await browser.close();
  }
}

export const indeedSource: JobSource = {
  id: "indeed",
  region: "global",
  name: "Indeed",
  kind: "real browser (Playwright), search-engine fallback",
  async search(q) {
    let jobs = await browserSlot(() => browserSearch(q)).catch((err) => {
      console.warn(`[indeed] browser search failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });
    if (jobs === null) {
      const query = `site:indeed.com/viewjob ${q.keywords.split(",")[0].trim()} ${q.location}`.trim();
      jobs = parseIndeedSearchResults(await webSearch(query, { userId: q.userId }));
    }
    // Indeed already matched keywords + location; re-check only type/remote/age.
    return jobs.filter((j) => matchesQuery(j, { ...q, keywords: "", location: "" })).slice(0, q.limit);
  },
};
