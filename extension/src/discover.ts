/**
 * Job discovery in the user's own browser: same source code as the server, run from the user's machine and IP,
 * so LinkedIn/Indeed see a normal visitor and the server only stores and scores what we post back.
 */
import { setBoardProvider, type Board } from "@/lib/sources/ats-common";
import { arbeitnowSource } from "@/lib/sources/arbeitnow";
import { ashbySource } from "@/lib/sources/ashby";
import { greenhouseSource } from "@/lib/sources/greenhouse";
import { hnSource } from "@/lib/sources/hn";
import { CHALLENGE, indeedSearchUrl, PAGES, parseIndeedSearchHtml } from "@/lib/sources/indeed-parse";
import { leverSource } from "@/lib/sources/lever";
import { linkedinSource } from "@/lib/sources/linkedin";
import { remoteokSource } from "@/lib/sources/remoteok";
import { remotiveSource } from "@/lib/sources/remotive";
import { simplifySource } from "@/lib/sources/simplify";
import { smartrecruitersSource } from "@/lib/sources/smartrecruiters";
import type { JobSource, RawJob, SourceQuery } from "@/lib/sources/types";
import { matchesQuery, pLimit } from "@/lib/sources/util";
import { workableSource } from "@/lib/sources/workable";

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

/** Indeed from the browser: a plain fetch carries the user's own cookies and IP. A challenge page = skipped, never solved. */
const indeedBrowser: JobSource = {
  id: "indeed",
  name: "Indeed",
  kind: "your browser",
  async search(q) {
    const jobs: RawJob[] = [];
    for (let i = 0; i < PAGES && jobs.length < q.limit; i++) {
      const res = await fetch(indeedSearchUrl(q, i * 10), { credentials: "include", signal: AbortSignal.timeout(20_000) });
      const html = await res.text();
      if (res.status === 403 || CHALLENGE.test(/<title>([^<]*)/i.exec(html)?.[1] ?? "")) {
        if (i) break;
        throw new Error("Indeed asked for a security check; open indeed.com once in this browser");
      }
      const cards = parseIndeedSearchHtml(html);
      if (!cards.length) break;
      jobs.push(...cards.filter((c) => !jobs.some((j) => j.externalId === c.externalId)));
    }
    return jobs.filter((j) => matchesQuery(j, { ...q, keywords: "", location: "" })).slice(0, q.limit);
  },
};

// Everything except ats-discovery (needs the server's search engine and writes companies).
export const BROWSER_SOURCES: JobSource[] = [
  linkedinSource,
  indeedBrowser,
  greenhouseSource,
  leverSource,
  ashbySource,
  smartrecruitersSource,
  workableSource,
  simplifySource,
  hnSource,
  remotiveSource,
  remoteokSource,
  arbeitnowSource,
];

const PER_SOURCE = 60;
const SOURCE_MS = 120_000;
/** Enough text to score on; keeps the upload small. */
const DESC_MAX = 6000;

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timed out after ${ms / 1000}s`)), ms))]);

let running = false;

/** Fetch every due search (or all, when the user asked) and post each one's jobs. Returns a one-line summary. */
export async function runDiscovery(api: Api, all = false): Promise<string> {
  if (running) return "Already finding jobs…";
  running = true;
  // MV3 kills an idle service worker after 30s; an extension API call every 20s keeps it alive during a run.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);
  try {
    const r = await api(`discover${all ? "?all=1" : ""}`);
    if (!r.ok) return String((r.data as { error?: string }).error ?? "Sign in first");
    const { searches, boards } = r.data as { searches: Task[]; boards: Record<string, Board[]> };
    if (!searches.length) return all ? "No active searches. Add one on the Searches page." : "Nothing due.";
    setBoardProvider(async (ats) => boards[ats] ?? []);
    let newJobs = 0;
    const rejected: string[] = [];
    for (const s of searches) {
      const q: SourceQuery = { ...s, limit: PER_SOURCE, userId: 0 };
      const sources = BROWSER_SOURCES.filter((x) => !s.sources.length || s.sources.includes(x.id));
      const jobs: RawJob[] = [];
      const bySource: Record<string, number> = {};
      const failed: Record<string, string> = {};
      const limit = pLimit(3);
      await Promise.all(
        sources.map((src) =>
          limit(async () => {
            try {
              const found = await withTimeout(src.search({ ...q, deadline: Date.now() + SOURCE_MS - 25_000 }), SOURCE_MS);
              bySource[src.id] = found.length;
              jobs.push(...found.slice(0, PER_SOURCE * 2).map((j) => ({ ...j, description: j.description?.slice(0, DESC_MAX) })));
            } catch (err) {
              failed[src.id] = (err instanceof Error ? err.message : String(err)).slice(0, 300);
            }
          }),
        ),
      );
      const post = await api("discover", "POST", { searchId: s.id, jobs, bySource, failed });
      if (post.ok) newJobs += (post.data as { newJobs: number }).newJobs;
      else {
        const why = String((post.data as { error?: string }).error ?? post.status);
        rejected.push(`${s.name}: ${why}`);
        // Still mark the search run, so a payload the server refuses isn't re-scraped every 5 minutes.
        if (post.status === 400 || post.status === 413) await api("discover", "POST", { searchId: s.id, jobs: [], bySource, failed: { ...failed, upload: why.slice(0, 300) } });
      }
    }
    await chrome.storage.local.set({ lastDiscovery: Date.now() });
    return `Ran ${searches.length} search(es) in your browser: ${newJobs} new job(s).${rejected.length ? ` Server rejected ${rejected.join("; ")}` : ""}`;
  } finally {
    clearInterval(keepAlive);
    running = false;
  }
}
