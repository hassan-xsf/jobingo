import * as cheerio from "cheerio";
import { BROWSER_UA } from "@/lib/search";
import { extractEmails, rankEmails } from "./emails";
import { absoluteUrl, hostOf, parseRobots } from "./html";

const PATHS = ["/", "/about", "/team", "/contact", "/careers", "/jobs"];
const MAX_PAGES = 6;

async function get(url: string): Promise<{ html: string; finalUrl: string } | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": BROWSER_UA, Accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) return null;
    return { html: (await res.text()).slice(0, 2_000_000), finalUrl: res.url };
  } catch {
    return null;
  }
}

/**
 * Emails published on the company's own site, best first. Crawls at most 6 pages: home, the usual
 * about/team/contact/careers/jobs paths, swapping in contact/careers links found on the home page.
 */
export async function crawlSiteEmails(domain: string): Promise<string[]> {
  const base = `https://${domain}`;
  const robots = await fetch(`${base}/robots.txt`, { headers: { "User-Agent": BROWSER_UA }, signal: AbortSignal.timeout(8000) })
    .then(async (r) => (r.ok ? parseRobots(await r.text(), "jobingo") : () => true))
    .catch(() => () => true);

  const queue = PATHS.map((p) => `${base}${p}`);
  const seen = new Set<string>();
  const found: string[] = [];
  let pages = 0;
  while (queue.length && pages < MAX_PAGES) {
    const url = queue.shift()!;
    const key = url.replace(/\/+$/, "");
    if (seen.has(key) || !robots(url)) continue;
    seen.add(key);
    const page = await get(url);
    pages++;
    if (!page) continue;
    const $ = cheerio.load(page.html);
    found.push(...extractEmails($, page.html, domain));
    if (pages === 1) {
      // Real contact/careers pages linked from home beat guessed paths.
      const linked: string[] = [];
      $("a[href]").each((_, el) => {
        const href = absoluteUrl($(el).attr("href"), page.finalUrl);
        const text = `${$(el).text()} ${href ?? ""}`.toLowerCase();
        if (href && hostOf(href).endsWith(domain) && /contact|career|jobs|team|about|join/.test(text)) linked.push(href.split("#")[0]);
      });
      queue.unshift(...[...new Set(linked)].slice(0, 3));
    }
  }
  return rankEmails([...new Set(found)], domain);
}
