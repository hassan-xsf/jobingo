/**
 * Service worker: the only place that talks to the Jobingo server (host_permissions bypass page CORS/CSP).
 * Messages: {type:"api", path, method?, body?} → {ok, status, data} ; {type:"cv", id} → {ok, base64, filename, mime}
 */

import { isTabBoard } from "@/lib/sources/tab-boards";
import { regionOf } from "@/lib/sources/types";
import { BROWSER_SOURCES, runDiscovery, runIndeedLatest } from "./discovery";
import { getSettings } from "./settings";

const DEFAULT_SERVER = "http://localhost:3100";

async function config(): Promise<{ server: string; token: string }> {
  const s = await chrome.storage.local.get(["server", "token"]);
  return { server: String(s.server || DEFAULT_SERVER).replace(/\/+$/, ""), token: String(s.token || "") };
}

async function api(path: string, method = "GET", body?: unknown) {
  const { server, token } = await config();
  const res = await fetch(`${server}/api/ext/${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function cv(id: number) {
  const { server, token } = await config();
  const res = await fetch(`${server}/api/ext/cv/${id}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) return { ok: false, status: res.status };
  const buf = new Uint8Array(await res.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return {
    ok: true,
    base64: btoa(bin),
    mime: res.headers.get("content-type") || "application/pdf",
    filename: decodeURIComponent(res.headers.get("x-filename") || "resume.pdf"),
  };
}

// ── apply queue: open top matches in background tabs and fill each one in the user's own browser ──

/** Open the next n unapplied matches; each tab is filled once it loads. The user reviews and submits. */
async function openQueue(n: number) {
  const r = await api(`queue?n=${n + 20}`);
  if (!r.ok) return { ok: false, text: String((r.data as { error?: string }).error ?? "Sign in first") };
  const { opened = {} } = (await chrome.storage.local.get("opened")) as { opened?: Record<string, number> };
  const weekAgo = Date.now() - 7 * 86_400_000;
  for (const k of Object.keys(opened)) if (opened[k] < weekAgo) delete opened[k];
  // Skip ones opened in the last week, so closing a tab without submitting doesn't reopen it every click.
  const next = (r.data as { jobId: number; url: string }[]).filter((j) => !opened[j.jobId]).slice(0, n);
  const { fillTabs = {} } = (await chrome.storage.session.get("fillTabs")) as { fillTabs?: Record<string, number> };
  const { autoFillQueue } = await getSettings();
  for (const j of next) {
    const tab = await chrome.tabs.create({ url: j.url, active: false });
    await setTabJob(tab.id, j.jobId);
    if (autoFillQueue) fillTabs[tab.id] = j.jobId;
    opened[j.jobId] = Date.now();
  }
  await chrome.storage.session.set({ fillTabs });
  await chrome.storage.local.set({ opened });
  return {
    ok: true,
    text: next.length
      ? `Opened ${next.length} application(s). ${autoFillQueue ? "Each tab fills itself; review and click Submit." : "Click Fill in each tab, review, then Submit."}`
      : "No new matches above your minimum score.",
  };
}

interface FillResult {
  filled: number;
  missing: number;
  note?: string;
  error?: string;
}

/**
 * Fill every frame of a tab and add up what each did: forms are often embedded in an iframe (Greenhouse on a company
 * site), and a plain tab message would only hear back from the first frame. Injects content.js if the tab predates it.
 */
async function fillTab(tabId: number): Promise<{ ok: boolean; text: string }> {
  const ask = async (): Promise<FillResult[]> => {
    const res = (await chrome.scripting
      .executeScript({ target: { tabId, allFrames: true }, func: () => (globalThis as { __jobingoFill?: () => Promise<unknown> }).__jobingoFill?.() ?? null })
      .catch(() => [])) as { result?: FillResult | null }[];
    return res.map((r) => r.result).filter((r): r is FillResult => !!r);
  };
  let parts = await ask();
  if (!parts.length) {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] }).catch(() => {});
    parts = await ask();
  }
  if (!parts.length) return { ok: false, text: "Can't run on this page" };
  const filled = parts.reduce((n, p) => n + p.filled, 0);
  const missing = parts.reduce((n, p) => n + p.missing, 0);
  const error = parts.find((p) => p.error)?.error;
  const note = parts.find((p) => p.note)?.note;
  if (error && !filled) return { ok: false, text: error };
  return { ok: true, text: `${note ? `${note} ` : ""}Filled ${filled} field${filled === 1 ? "" : "s"}${missing ? `, ${missing} need you (amber)` : ""}. Review, then submit yourself.` };
}

/** Which Jobingo job each opened tab is for, so the application it records is linked to that job. */
async function setTabJob(tabId: number, jobId: number) {
  const { tabJobs = {} } = (await chrome.storage.session.get("tabJobs")) as { tabJobs?: Record<string, number> };
  tabJobs[tabId] = jobId;
  await chrome.storage.session.set({ tabJobs });
}
const tabJob = async (tabId?: number) => ({ jobId: tabId ? (((await chrome.storage.session.get("tabJobs")) as { tabJobs?: Record<string, number> }).tabJobs?.[tabId] ?? null) : null });

/** One click from the Jobingo site: open the apply page in front and fill it as soon as it loads. */
async function openFill(url: string, jobId: number) {
  const tab = await chrome.tabs.create({ url, active: true });
  await setTabJob(tab.id, jobId);
  const { fillTabs = {} } = (await chrome.storage.session.get("fillTabs")) as { fillTabs?: Record<string, number> };
  fillTabs[tab.id] = jobId;
  await chrome.storage.session.set({ fillTabs });
  return { ok: true };
}

// ── auto apply all: work through a list one job at a time. Each tab fills itself; the next opens when you submit or close it ──

interface ApplyQueue {
  jobs: { jobId: number; url: string }[];
  total: number;
  tabId?: number;
  /** Job open in tabId, and whether its tab has finished (submitted or skipped) and is about to close. */
  cur?: number;
  done?: boolean;
  skipped?: { jobId: number; reason: string }[];
}
const getQueue = async () => ((await chrome.storage.local.get("applyQueue")) as { applyQueue?: ApplyQueue }).applyQueue;

async function nextApply() {
  const q = await getQueue();
  if (!q) return;
  const job = q.jobs.shift();
  if (!job) return void (await chrome.storage.local.remove("applyQueue"));
  const tab = await chrome.tabs.create({ url: job.url, active: true });
  await setTabJob(tab.id, job.jobId);
  q.tabId = tab.id;
  q.cur = job.jobId;
  delete q.done;
  await chrome.storage.local.set({ applyQueue: q });
  const { fillTabs = {} } = (await chrome.storage.session.get("fillTabs")) as { fillTabs?: Record<string, number> };
  fillTabs[tab.id] = job.jobId;
  await chrome.storage.session.set({ fillTabs });
}

async function startApplyAll(jobs: { jobId: number; url: string }[]) {
  const ok = jobs.filter((j) => /^https?:\/\//i.test(j.url)).slice(0, 100);
  if (!ok.length) return { ok: false, text: "No jobs to apply to" };
  await chrome.storage.local.set({ applyQueue: { jobs: ok, total: ok.length } });
  await nextApply();
  return { ok: true, text: `Applying to ${ok.length} jobs` };
}

chrome.tabs.onRemoved.addListener(async (tabId: number) => {
  const q = await getQueue();
  if (q?.tabId !== tabId) return;
  // Closed by hand before it finished: park it so a re-run doesn't open it again.
  if (!q.done && q.cur) {
    (q.skipped ??= []).push({ jobId: q.cur, reason: "tab closed before it finished" });
    await chrome.storage.local.set({ applyQueue: q });
    void api("queue-result", "POST", { jobId: q.cur, outcome: "attention", reason: "tab closed before it finished" });
  }
  await nextApply();
});

/** Is this the queue's open tab? Its content script then drives the form on its own. */
const autoMode = async (tabId?: number) => {
  const q = await getQueue();
  return { ok: true, auto: !!q && !!tabId && q.tabId === tabId && !q.done };
};

/** The queue's tab was submitted (leave the confirmation up a moment) or given up on (close now); closing it opens the next job. */
async function autoDone(tabId?: number, reason?: string, linger?: number) {
  const q = await getQueue();
  if (!q || !tabId || q.tabId !== tabId || q.done) return { ok: true };
  q.done = true;
  if (reason) (q.skipped ??= []).push({ jobId: q.cur!, reason });
  await chrome.storage.local.set({ applyQueue: q });
  if (q.cur) void api("queue-result", "POST", { jobId: q.cur, outcome: reason ? "attention" : "applied", reason: reason ?? "" });
  setTimeout(() => void chrome.tabs.remove(tabId).catch(() => {}), Math.min(linger ?? (reason ? 0 : 3000), 15_000));
  return { ok: true };
}

chrome.tabs.onUpdated.addListener(async (tabId: number, info: { status?: string }) => {
  if (info.status !== "complete") return;
  const { fillTabs = {} } = (await chrome.storage.session.get("fillTabs")) as { fillTabs?: Record<string, number> };
  if (!fillTabs[tabId]) return;
  delete fillTabs[tabId];
  await chrome.storage.session.set({ fillTabs });
  setTimeout(() => void fillTab(tabId), 1500); // SPA forms (Ashby, Lever) render after load
});

chrome.runtime.onMessage.addListener((msg: { type: string; path?: string; method?: string; body?: unknown; id?: number; n?: number; searchId?: number; url?: string; jobId?: number; jobs?: { jobId: number; url: string }[]; reason?: string; linger?: number; tabId?: number }, sender: { tab?: { id: number } }, reply: (r: unknown) => void) => {
  const p =
    msg.type === "fillAll"
      ? fillTab(msg.tabId ?? sender.tab?.id ?? 0)
      : msg.type === "tabJob"
        ? tabJob(sender.tab?.id)
        : msg.type === "api"
      ? api(msg.path!, msg.method, msg.body)
      : msg.type === "openFill"
        ? openFill(msg.url!, msg.jobId ?? 1)
        : msg.type === "applyAll"
          ? startApplyAll(msg.jobs ?? [])
          : msg.type === "applyStop"
            ? Promise.all([chrome.storage.local.remove("applyQueue"), chrome.storage.session.remove("fillTabs")]).then(() => ({ ok: true }))
            : msg.type === "submitted" || msg.type === "autoDone"
              ? autoDone(sender.tab?.id, msg.reason, msg.linger)
              : msg.type === "autoMode"
              ? autoMode(sender.tab?.id)
              : msg.type === "cv"
        ? cv(msg.id!)
        : msg.type === "queue"
          ? openQueue(Math.min(Math.max(msg.n ?? 5, 1), 20))
          : msg.type === "discover"
            ? runDiscovery(api, true, msg.searchId).then((text) => ({ ok: true, text }))
            : msg.type === "sources"
              ? Promise.resolve(BROWSER_SOURCES.map((s) => ({ id: s.id, name: s.name, region: regionOf(s), tab: isTabBoard(s), signIn: isTabBoard(s) ? s.tab.signIn : undefined, loginHelps: isTabBoard(s) && !!s.tab.loginHelps })))
              : Promise.resolve({ ok: false, status: 400, data: { error: "unknown message" } });
  p.then(reply, (err: unknown) => reply({ ok: false, status: 0, data: { error: `Can't reach Jobingo server: ${err instanceof Error ? err.message : String(err)}` } }));
  return true; // async reply
});

// ── discovery: every N minutes (settings), run due searches from this browser (user's IP + cookies) and post the jobs back ──
async function scheduleDiscovery() {
  const s = await getSettings();
  const a = (await chrome.alarms.get("discover")) as { periodInMinutes?: number } | undefined;
  if (!s.autoDiscover) return void (a && (await chrome.alarms.clear("discover")));
  if (!a || a.periodInMinutes !== s.discoverEvery) chrome.alarms.create("discover", { delayInMinutes: 1, periodInMinutes: s.discoverEvery });
}
void scheduleDiscovery();
chrome.storage.onChanged.addListener((changes: Record<string, unknown>, area: string) => {
  if (area === "local" && "settings" in changes) void scheduleDiscovery();
});
// Indeed PK newest jobs for everyone's searches, every 45 min while Chrome is open (Indeed blocks the server).
// Same opt-in as background searches; skipped when the user unticked Indeed.
void chrome.alarms.get("indeedLatest").then((a: unknown) => a || chrome.alarms.create("indeedLatest", { delayInMinutes: 2, periodInMinutes: 45 }));
chrome.alarms.onAlarm.addListener(async (a: { name: string }) => {
  if (a.name !== "indeedLatest") return;
  const s = await getSettings();
  if (!(await config()).token || !s.autoDiscover || s.skipSources.includes("indeed")) return;
  const text = await runIndeedLatest(api).catch((err: unknown) => `Indeed PK failed: ${err instanceof Error ? err.message : String(err)}`);
  await chrome.storage.local.set({ lastIndeedLatest: { at: Date.now(), text } });
});
chrome.alarms.onAlarm.addListener(async (a: { name: string }) => {
  if (a.name !== "discover" || !(await config()).token || !(await getSettings()).autoDiscover) return;
  await runDiscovery(api).catch((err: unknown) => console.warn("[jobingo] discovery failed", err));
});
