/**
 * Real-browser scanning: open a board's search page in a background tab of a minimized "Jobingo scan" window,
 * wait for it to render (and for a bot check to clear by itself), scroll, read the job cards, close the tab.
 * Never solves captchas and never signs in: a login wall or a challenge is reported back so the user can act.
 */
import type { TabBoard, TabCfg } from "@/lib/sources/tab-boards";
import { cardToJob, extractJobs, type TabResult } from "@/lib/sources/card-reader";
import type { JobSource, RawJob } from "@/lib/sources/types";
import { matchesQuery, pLimit } from "@/lib/sources/util";
import { autoScroll } from "./tab-extract";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const CHALLENGE = /just a moment|attention required|security check|verify you are human|one more step|checking your browser/i;
/** 3 pages loading at once across all boards: fast, and gentle on the user's machine. */
const slot = pLimit(3);

let scanWindow: number | null = null;
async function openTab(url: string): Promise<number> {
  if (scanWindow != null) {
    try {
      await chrome.windows.get(scanWindow);
      return (await chrome.tabs.create({ windowId: scanWindow, url, active: false })).id!;
    } catch {
      scanWindow = null;
    }
  }
  const w = await chrome.windows.create({ url, focused: false, state: "minimized" });
  scanWindow = w.id!;
  return w.tabs![0].id!;
}

/** Close the scan window after a run. */
export async function closeScanWindow() {
  if (scanWindow != null) await chrome.windows.remove(scanWindow).catch(() => {});
  scanWindow = null;
}

function loaded(tabId: number, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      chrome.tabs.onUpdated.removeListener(on);
      resolve();
    };
    const on = (id: number, info: { status?: string }) => id === tabId && info.status === "complete" && done();
    const t = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(on);
    void chrome.tabs.get(tabId).then((tab: { status?: string }) => tab.status === "complete" && done(), done);
  });
}

/** Load `url` in a tab and run `fn` in it once rendered. */
export function inTab<T>(url: string, fn: (tabId: number) => Promise<T>): Promise<T> {
  return slot(async () => {
    const tabId = await openTab(url);
    try {
      await loaded(tabId, 30_000);
      // Cloudflare-style checks usually clear on their own in a real browser within a few seconds.
      for (let i = 0; i < 4 && CHALLENGE.test((await chrome.tabs.get(tabId)).title ?? ""); i++) await sleep(4000);
      await sleep(2500); // SPA lists render after "complete"
      return await fn(tabId);
    } finally {
      await chrome.tabs.remove(tabId).catch(() => {});
    }
  });
}

async function run<A extends unknown[], R>(tabId: number, func: (...a: A) => R, args: A): Promise<Awaited<R>> {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return r?.result as Awaited<R>;
}

export const scanPage = (url: string, cfg: TabCfg): Promise<TabResult> =>
  inTab(url, async (tabId) => {
    await run(tabId, autoScroll, [3]);
    return run(tabId, extractJobs, [cfg]);
  });

/** The rendered HTML of a page (for boards with their own parser, e.g. Indeed's embedded job JSON). */
export const pageHtml = (url: string): Promise<string> => inTab(url, (tabId) => run(tabId, () => document.documentElement.outerHTML, []));

export type SiteState = { state: TabResult["state"] | "error"; jobs: number; at: number };

/** A tab board as a runnable source. `onState` records how each site went (login wall, bot check…). */
export function tabSource(b: TabBoard, onState: (id: string, s: SiteState) => void): JobSource {
  return {
    ...b,
    async search(q) {
      const urls = b.tab.urls(q);
      if (!urls.length) return [];
      const jobs: RawJob[] = [];
      const states: TabResult["state"][] = [];
      await Promise.all(
        urls.map(async (url) => {
          if (q.deadline && Date.now() > q.deadline) return;
          const r = await scanPage(url, b.tab.cfg);
          states.push(r.state);
          for (const j of r.jobs) {
            if (jobs.some((x) => x.url === j.url)) continue;
            const job = cardToJob(b.id, j);
            if (b.region === "pk" && !job.location) job.location = "Pakistan"; // national boards: nationwide or unstated
            jobs.push(job);
          }
        }),
      );
      const state = jobs.length ? "ok" : (states.find((s) => s === "login" || s === "challenge") ?? "empty");
      onState(b.id, { state, jobs: jobs.length, at: Date.now() });
      if (state === "login") throw new Error(`${b.name} wants you signed in: sign in once in this browser${b.tab.signIn ? ` (${b.tab.signIn})` : ""}`);
      if (state === "challenge") throw new Error(`${b.name} showed a security check: open it once in this browser, pass the check, then run again`);
      return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
    },
  };
}
