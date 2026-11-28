// Dev tool: open job-board search pages in Chromium, print the page title and the most common link shapes, so a new
// tab/html board's job-link RegExp can be picked. With a RegExp, runs the real card reader and prints what it reads.
// Run: npx tsx scripts/board-scout.ts <url> [linkRegExp | tab board id] [--headed]
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { extractJobs } from "@/lib/sources/card-reader";
import { TAB_BOARDS } from "@/lib/sources/tab-boards";

const args = process.argv.slice(2).filter((a) => a !== "--headed");
const [url, link] = args;
const browser = await chromium.launch({ channel: "chrome", headless: !process.argv.includes("--headed"), args: ["--disable-blink-features=AutomationControlled"] });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await page.addInitScript("window.__name = (f) => f"); // tsx helper
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
  for (let i = 0; i < 4 && /just a moment|attention required|security check|verify|interruption/i.test(await page.title()); i++) await page.waitForTimeout(4000);
  await page.waitForTimeout(4000);
  const scroll = () =>
    page.evaluate(async () => {
      for (let i = 0; i < 3; i++) {
        window.scrollTo(0, document.documentElement.scrollHeight);
        await new Promise((r) => setTimeout(r, 900));
      }
    });
  // Some boards redirect once after load (Careerjet, Monster): settle and retry.
  await scroll().catch(async () => {
    await page.waitForLoadState("load");
    await page.waitForTimeout(4000);
    await scroll();
  });
  console.log(`title: ${await page.title()}\nurl: ${page.url()}`);
  if (process.env.SAVE) writeFileSync(process.env.SAVE, await page.content()); // rendered HTML, for picking selectors offline
  if (link) {
    const cfg = TAB_BOARDS.find((b) => b.id === link)?.tab.cfg ?? { link, companyFallback: process.env.FALLBACK, title: process.env.TITLE, company: process.env.COMPANY, location: process.env.LOC };
    const r = await page.evaluate(extractJobs, cfg);
    console.log(`${r.jobs.length} jobs, ${r.state}`);
    if (process.env.CARD) {
      // The 2nd job link's card (largest ancestor holding only that job), compacted.
      const html = await page.evaluate((src) => {
        const re = new RegExp(src, "i");
        const links = [...document.querySelectorAll("a[href]")].filter((a) => re.test((a as HTMLAnchorElement).href));
        let c: Element = links[1] ?? links[0];
        const ids = (e: Element) => new Set([...e.querySelectorAll("a[href]")].filter((a) => re.test((a as HTMLAnchorElement).href)).map((a) => (a as HTMLAnchorElement).href.split("?")[0]));
        while (c?.parentElement && ids(c.parentElement).size <= 1) c = c.parentElement;
        return c?.outerHTML.replace(/<svg[\s\S]*?<\/svg>/g, "<svg/>").replace(/\s+/g, " ").replace(/ (style|srcset|sizes)="[^"]*"/g, "") ?? "(no link)";
      }, link);
      console.log(html.slice(0, Number(process.env.CARD) || 1500));
    }
    for (const j of r.jobs.slice(0, 5)) console.log(`  ${j.title} | ${j.company} | ${j.location} | ${j.url.slice(0, 100)}`);
  } else {
    const shapes = await page.evaluate(() => {
      const n: Record<string, number> = {};
      for (const a of document.querySelectorAll("a[href]")) {
        const h = (a as HTMLAnchorElement).href;
        if (!h.startsWith("http")) continue;
        const u = new URL(h);
        const k = u.host + u.pathname.replace(/\d+/g, "N").replace(/[a-z0-9]+(-[a-z0-9]+){2,}/gi, "SLUG");
        n[k] = (n[k] ?? 0) + 1;
      }
      return Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 8);
    });
    for (const [k, v] of shapes) console.log(`  ${v}× ${k}`);
  }
} finally {
  await browser.close();
}
