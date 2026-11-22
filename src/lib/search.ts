import * as cheerio from "cheerio";
import { env } from "@/lib/env";
import { getSetting } from "@/lib/settings";
import { sharedCached } from "@/lib/shared-cache";
import { BROWSER_UA } from "@/lib/sources/util";

/**
 * Web search (ported from LEDO src/providers/search.ts). Free first:
 *   searxng     self-hosted (SEARXNG_URL), unlimited
 *   duckduckgo  no key, rate limited if pushed
 *   serper/brave  only if the user saved a key in Settings → Search
 * Each provider is tried in order until one returns.
 */

export interface SearchResult {
  url: string;
  title: string;
  snippet: string;
}

export { BROWSER_UA };

/** Cached 6h per query in Postgres: results are public, so every user (web and worker) shares one request. */
export function webSearch(query: string, opts: { userId?: number; page?: number } = {}): Promise<SearchResult[]> {
  return sharedCached(`web:${opts.page ?? 0}:${query.trim().toLowerCase()}`, () => webSearchUncached(query, opts), 6 * 3_600_000);
}

async function webSearchUncached(query: string, opts: { userId?: number; page?: number }): Promise<SearchResult[]> {
  const page = opts.page ?? 0;
  const keys = opts.userId ? await getSetting(opts.userId, "search") : { serperKey: "", braveKey: "" };
  const chain: [string, () => Promise<SearchResult[]>][] = [];
  if (env.SEARXNG_URL) chain.push(["searxng", () => searxng(query, page)]);
  if (keys.serperKey) chain.push(["serper", () => serper(query, page, keys.serperKey)]);
  if (keys.braveKey) chain.push(["brave", () => brave(query, page, keys.braveKey)]);
  chain.push(["duckduckgo", () => duckduckgo(query, page)]);
  const errors: string[] = [];
  for (const [id, fn] of chain) {
    try {
      const r = await fn();
      if (r.length || id === chain[chain.length - 1][0]) return r;
      errors.push(`${id}: no results`);
    } catch (err) {
      errors.push(`${id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (errors.every((e) => e.endsWith("no results"))) return [];
  throw new Error(`All search providers failed: ${errors.join("; ")}`);
}

async function getJson(url: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

export async function searxng(q: string, page = 0): Promise<SearchResult[]> {
  const base = env.SEARXNG_URL.replace(/\/+$/, "");
  const params = new URLSearchParams({ q, format: "json", pageno: String(page + 1) });
  const data = (await getJson(`${base}/search?${params}`, { headers: { Accept: "application/json" } })) as {
    results?: { url: string; title?: string; content?: string }[];
  };
  return (data.results ?? []).map((r) => ({ url: r.url, title: r.title ?? "", snippet: r.content ?? "" }));
}

async function serper(q: string, page: number, key: string): Promise<SearchResult[]> {
  const data = (await getJson("https://google.serper.dev/search", {
    method: "POST",
    headers: { "X-API-KEY": key, "Content-Type": "application/json" },
    body: JSON.stringify({ q, page: page + 1, num: 10 }),
  })) as { organic?: { link: string; title?: string; snippet?: string }[] };
  return (data.organic ?? []).map((r) => ({ url: r.link, title: r.title ?? "", snippet: r.snippet ?? "" }));
}

async function brave(q: string, page: number, key: string): Promise<SearchResult[]> {
  const params = new URLSearchParams({ q, count: "20", offset: String(Math.min(page, 9)) });
  const data = (await getJson(`https://api.search.brave.com/res/v1/web/search?${params}`, {
    headers: { "X-Subscription-Token": key, Accept: "application/json" },
  })) as { web?: { results?: { url: string; title?: string; description?: string }[] } };
  return (data.web?.results ?? []).map((r) => ({ url: r.url, title: r.title ?? "", snippet: (r.description ?? "").replace(/<[^>]+>/g, "") }));
}

async function duckduckgo(q: string, page: number): Promise<SearchResult[]> {
  const body = new URLSearchParams({ q, s: String(page * 30), dc: String(page * 30 + 1), kl: "wt-wt" });
  const res = await fetch("https://html.duckduckgo.com/html/", {
    method: "POST",
    body,
    headers: { "User-Agent": BROWSER_UA, "Content-Type": "application/x-www-form-urlencoded", Accept: "text/html" },
    signal: AbortSignal.timeout(20_000),
  });
  const html = await res.text();
  if (!res.ok || /anomaly-modal|challenge-form/.test(html)) throw new Error(`DuckDuckGo is rate limiting (HTTP ${res.status})`);
  return parseDuckDuckGo(html);
}

export function parseDuckDuckGo(html: string): SearchResult[] {
  const $ = cheerio.load(html);
  const out: SearchResult[] = [];
  $(".result").each((_, el) => {
    const a = $(el).find("a.result__a").first();
    let href = a.attr("href") ?? "";
    const uddg = /[?&]uddg=([^&]+)/.exec(href)?.[1];
    if (uddg) href = decodeURIComponent(uddg);
    if (href.startsWith("//")) href = `https:${href}`;
    if (!/^https?:\/\//.test(href)) return;
    out.push({ url: href, title: a.text().trim(), snippet: $(el).find(".result__snippet").text().trim() });
  });
  return out;
}
