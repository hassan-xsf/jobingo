/**
 * Job discovery in the user's own browser: same source code as the server, run from the user's machine and IP,
 * so LinkedIn/Indeed see a normal visitor and the server only stores and scores what we post back.
 * Boards that block robots (Glassdoor, ZipRecruiter…) are opened in background tabs (tabs.ts).
 */
import { setBoardProvider, type Board } from "@/lib/sources/ats-common";
import { catalog } from "@/lib/sources/catalog";
import { CHALLENGE, indeedHost, indeedSearchUrl, parseIndeedSearchHtml } from "@/lib/sources/indeed-parse";
import { isTabBoard } from "@/lib/sources/tab-boards";
import type { JobSource, RawJob, SourceQuery } from "@/lib/sources/types";
import { matchesQuery, pLimit } from "@/lib/sources/util";
import { getSettings } from "./settings";
import { closeScanWindow, pageHtml, tabSource, type SiteState } from "./tabs";

type Api = (path: string, method?: string, body?: unknown) => Promise<{ ok: boolean; status: number; data: unknown }>;

interface Task {
  id: number;
  name: string;
  keywords: string;
  location: string;
  remoteOnly: boolean;
  jobType: string;
  maxAgeDays: number;
  sources: string[];
}

/** Your own Chrome gets far more Indeed pages than a server before any check. */
const INDEED_PAGES = 5;

/**
 * Indeed from the browser: a plain fetch carries the user's own cookies and IP. If Indeed answers with a security
 * check, the page is opened in a real tab instead (checks usually clear by themselves there). Never solved.
 */
const indeedBrowser: JobSource = {
  id: "indeed",
  name: "Indeed",
  region: "global",
  kind: "your browser (incl. pk.indeed.com)",
  async search(q) {
    const jobs: RawJob[] = [];
    for (let i = 0; i < INDEED_PAGES && jobs.length < q.limit; i++) {
      const url = indeedSearchUrl(q, i * 10);
      const res = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(20_000) });
      let html = await res.text();
      if (res.status === 403 || CHALLENGE.test(/<title>([^<]*)/i.exec(html)?.[1] ?? "")) {
        if (!(await getSettings()).tabScan) {
          if (i) break;
          throw new Error("Indeed asked for a security check; open indeed.com once in this browser");
        }
        html = await pageHtml(url);
      }
      const cards = parseIndeedSearchHtml(html, indeedHost(q.location));
      if (!cards.length) break;
      jobs.push(...cards.filter((c) => !jobs.some((j) => j.externalId === c.externalId)));
    }
    return jobs.filter((j) => matchesQuery(j, { ...q, keywords: "", location: "" })).slice(0, q.limit);
  },
};

/** How each real-browser site went last time (login wall, bot check...): the popup's "unlock more jobs" list. */
const siteStates: Record<string, SiteState> = {};
const recordState = (id: string, st: SiteState) => {
  siteStates[id] = st;
};

// The shared catalog (everything except ats-discovery, which needs the server's search engine and writes companies).
export const BROWSER_SOURCES: JobSource[] = catalog(indeedBrowser).map((s) => (isTabBoard(s) ? tabSource(s, recordState) : s));

const PER_SOURCE = 60;
const SOURCE_MS = 120_000;
/** Enough text to score on; keeps the upload small. */
const DESC_MAX = 6000;

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timed out after ${ms / 1000}s`)), ms))]);

let running = false;

export interface Progress {
  running: boolean;
  search: string;
  done: number;
  total: number;
  found: number;
  newJobs: number;
  at: number;
}
const progress = (p: Partial<Progress>) => chrome.storage.local.set({ discoverProgress: { running: true, search: "", done: 0, total: 0, found: 0, newJobs: 0, ...p, at: Date.now() } });

/**
 * Fetch every due search (or all, when the user asked, or just `searchId`) and post each one's jobs.
 * Progress goes to storage ("discoverProgress") for the popup and the Jobingo website. Returns a one-line summary.
 */
export async function runDiscovery(api: Api, all = false, searchId?: number): Promise<string> {
  if (running) return "Already finding jobs…";
  running = true;
  // MV3 kills an idle service worker after 30s; an extension API call every 20s keeps it alive during a run.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);
  try {
    const r = await api(`discover${all || searchId ? "?all=1" : ""}`);
    if (!r.ok) return String((r.data as { error?: string }).error ?? "Sign in first");
    const data = r.data as { searches: Task[]; boards: Record<string, Board[]> };
    const searches = searchId ? data.searches.filter((s) => s.id === searchId) : data.searches;
    if (!searches.length) return searchId ? "That search is paused or gone." : all ? "No active searches. Add one on the Searches page." : "Nothing due.";
    setBoardProvider(async (ats) => data.boards[ats] ?? []);
    const settings = await getSettings();
    const usable = (x: JobSource) =>
      !settings.skipSources.includes(x.id) && (!isTabBoard(x) || settings.tabScan) && (x.id !== "linkedin-signed-in" || settings.linkedinSignedIn);
    let newJobs = 0;
    let found = 0;
    const rejected: string[] = [];
    for (const [n, s] of searches.entries()) {
      const q: SourceQuery = { ...s, limit: PER_SOURCE, userId: 0 };
      const sources = BROWSER_SOURCES.filter((x) => (!s.sources.length || s.sources.includes(x.id)) && usable(x));
      const jobs: RawJob[] = [];
      const bySource: Record<string, number> = {};
      const failed: Record<string, string> = {};
      let done = 0;
      const tick = () => progress({ search: `${s.name} (${n + 1}/${searches.length})`, done, total: sources.length, found: found + jobs.length, newJobs });
      void tick();
      const limit = pLimit(3);
      await Promise.all(
        sources.map((src) =>
          limit(async () => {
            try {
              const got = await withTimeout(src.search({ ...q, deadline: Date.now() + SOURCE_MS - 25_000 }), SOURCE_MS);
              bySource[src.id] = got.length;
              jobs.push(...got.slice(0, PER_SOURCE * 2).map((j) => ({ ...j, description: j.description?.slice(0, DESC_MAX) })));
            } catch (err) {
              failed[src.id] = (err instanceof Error ? err.message : String(err)).slice(0, 300);
            }
            done++;
            void tick();
          }),
        ),
      );
      found += jobs.length;
      const post = await api("discover", "POST", { searchId: s.id, jobs, bySource, failed });
      if (post.ok) newJobs += (post.data as { newJobs: number }).newJobs;
      else {
        const why = String((post.data as { error?: string }).error ?? post.status);
        rejected.push(`${s.name}: ${why}`);
        // Still mark the search run, so a payload the server refuses isn't re-scraped every 5 minutes.
        if (post.status === 400 || post.status === 413) await api("discover", "POST", { searchId: s.id, jobs: [], bySource, failed: { ...failed, upload: why.slice(0, 300) } });
      }
    }
    const text = `Ran ${searches.length} search(es) in your browser: ${found} found, ${newJobs} new.${rejected.length ? ` Server rejected ${rejected.join("; ")}` : ""}`;
    const { siteStatus = {} } = (await chrome.storage.local.get("siteStatus")) as { siteStatus?: Record<string, SiteState> };
    await chrome.storage.local.set({ lastDiscovery: Date.now(), lastSummary: text, lastNew: newJobs, siteStatus: { ...siteStatus, ...siteStates } });
    return text;
  } finally {
    clearInterval(keepAlive);
    await closeScanWindow();
    await chrome.storage.local.set({ discoverProgress: { running: false, at: Date.now() } });
    running = false;
  }
}

/** Indeed Pakistan's newest jobs (it blocks the server): all of Pakistan, and remote, newest first, last 24h. */
const INDEED_LATEST = ["https://pk.indeed.com/jobs?l=Pakistan&sort=date&fromage=1", "https://pk.indeed.com/jobs?q=remote&sort=date&fromage=1"];
const LATEST_PAGES = 3;

/**
 * Background crawl (alarm "indeedLatest"): read a few newest-first pages of Indeed PK from this browser, politely,
 * and post them to /api/ext/latest, which adds them to the shared pool and every user's matching searches.
 * A security check opens the page in a scan tab (when allowed) and is never solved; otherwise that query stops.
 */
export async function runIndeedLatest(api: Api): Promise<string> {
  if (running) return "busy";
  running = true;
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);
  try {
    const { tabScan } = await getSettings();
    const jobs: RawJob[] = [];
    for (const base of INDEED_LATEST) {
      for (let i = 0; i < LATEST_PAGES; i++) {
        if (jobs.length) await new Promise((r) => setTimeout(r, 4000 + Math.random() * 4000));
        const url = i ? `${base}&start=${i * 10}` : base;
        const res = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(20_000) });
        let html = await res.text();
        if (res.status === 403 || CHALLENGE.test(/<title>([^<]*)/i.exec(html)?.[1] ?? "")) {
          if (!tabScan) break;
          html = await pageHtml(url);
        }
        const cards = parseIndeedSearchHtml(html, "pk.indeed.com").filter((c) => !jobs.some((j) => j.externalId === c.externalId));
        if (!cards.length) break;
        jobs.push(...cards.map((c) => ({ ...c, location: c.location || "Pakistan" })));
      }
    }
    if (!jobs.length) return "Indeed PK: 0 jobs read (security check or layout change)";
    const r = await api("latest", "POST", { jobs });
    return r.ok ? `Indeed PK: ${jobs.length} read, ${(r.data as { newJobs: number }).newJobs} new` : `Indeed PK: server said ${r.status}`;
  } finally {
    clearInterval(keepAlive);
    await closeScanWindow();
    running = false;
  }
}
