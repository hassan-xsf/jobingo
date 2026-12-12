// Not imported from background.ts: that would bundle its message listener into the popup too.
import { REGIONS, type Region } from "@/lib/sources/types";
import { getSettings, saveSettings, type ExtSettings } from "./settings";

const DEFAULT_SERVER = "http://localhost:3100";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const msg = (t: string) => ($("msg").textContent = t);

async function call(path: string, method = "GET", body?: unknown) {
  return (await chrome.runtime.sendMessage({ type: "api", path, method, body })) as { ok: boolean; status: number; data: Record<string, unknown> };
}

function ago(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

let view: "home" | "settings" = "home";

async function show() {
  const { token, server } = await chrome.storage.local.get(["token", "server"]);
  const srv = String(server || DEFAULT_SERVER);
  $<HTMLInputElement>("server").value = srv;
  $("serverText").textContent = srv.replace(/^https?:\/\//, "");
  $("ver").textContent = chrome.runtime.getManifest().version;
  const me = token ? await call("me") : null;
  const signedIn = !!me?.ok;
  $("login").hidden = signedIn;
  $("main").hidden = !signedIn || view !== "home";
  $("settingsView").hidden = !signedIn || view !== "settings";
  $("toSettings").hidden = !signedIn || view !== "home";
  $("toHome").hidden = !signedIn || view !== "settings";
  $("foot").hidden = !signedIn;
  $("who").textContent = signedIn ? `Signed in as ${me!.data.username}` : "Your job hunt, on autopilot";
  // The website compares this with its own user to tell whether the extension is on the same account.
  if (signedIn) await chrome.storage.local.set({ user: String(me!.data.username) });
  if (!signedIn && me && me.status !== 401) msg(String(me.data.error ?? "Can't reach the server"));
  if (signedIn) await renderStatus();
}

interface SourceInfo {
  id: string;
  name: string;
  region: Region;
  tab: boolean;
  signIn?: string;
  loginHelps: boolean;
}
type SiteState = { state: string; jobs: number; at: number };

/** Sites that find more when signed in, or that hit a login wall / bot check last run. */
async function renderUnlock() {
  const list = ((await chrome.runtime.sendMessage({ type: "sources" })) ?? []) as SourceInfo[];
  const { siteStatus = {} } = (await chrome.storage.local.get("siteStatus")) as { siteStatus?: Record<string, SiteState> };
  const s = await getSettings();
  const rows = list.filter((x) => x.tab && (x.loginHelps || ["login", "challenge"].includes(siteStatus[x.id]?.state ?? "")) && (x.id !== "linkedin-signed-in" || s.linkedinSignedIn));
  $("unlock").hidden = !rows.length || !s.tabScan;
  $("sites").replaceChildren(
    ...rows.map((x) => {
      const st = siteStatus[x.id];
      const li = document.createElement("li");
      const nm = document.createElement("span");
      nm.className = "nm";
      nm.textContent = x.name;
      const state = document.createElement("span");
      const bad = st && (st.state === "login" || st.state === "challenge");
      state.className = `st ${st?.state === "ok" ? "ok" : bad ? "warn" : ""}`;
      state.textContent = !st ? "not run yet" : st.state === "ok" ? `${st.jobs} jobs` : st.state === "login" ? "needs sign-in" : st.state === "challenge" ? "security check" : "no results";
      li.append(nm, state);
      if (x.signIn && st?.state !== "ok") {
        const a = document.createElement("a");
        a.href = x.signIn;
        a.textContent = st?.state === "challenge" ? "Open" : "Sign in";
        a.addEventListener("click", (e) => {
          e.preventDefault();
          chrome.tabs.create({ url: x.signIn });
        });
        li.append(a);
      }
      return li;
    }),
  );
}

type Progress = { running: boolean; search?: string; done?: number; total?: number; found?: number; newJobs?: number };
function renderProgress(p: Progress | undefined) {
  $("prog").hidden = !p?.running;
  if (!p?.running) return;
  $("progBar").style.width = `${p.total ? Math.round(((p.done ?? 0) / p.total) * 100) : 5}%`;
  $("progText").textContent = `${p.search ?? "Searching"}: ${p.done ?? 0}/${p.total ?? "?"} sites · ${p.found ?? 0} jobs found`;
}
chrome.storage.onChanged.addListener((c: Record<string, { newValue?: unknown }>, area: string) => {
  if (area !== "local") return;
  if (c.discoverProgress) renderProgress(c.discoverProgress.newValue as Progress);
  if (c.siteStatus) void renderUnlock();
});

async function renderStatus() {
  const s = await getSettings();
  const { discoverProgress } = (await chrome.storage.local.get("discoverProgress")) as { discoverProgress?: Progress };
  renderProgress(discoverProgress);
  void renderUnlock();
  const { lastDiscovery, lastNew } = (await chrome.storage.local.get(["lastDiscovery", "lastNew"])) as { lastDiscovery?: number; lastNew?: number };
  $<HTMLSelectElement>("n").value = String(s.queueCount);
  $("autoDot").className = `dot ${s.autoDiscover ? "on" : "off"}`;
  const when = lastDiscovery ? `Last run ${ago(lastDiscovery)}${lastNew != null ? ` · ${lastNew} new` : ""}` : "Not run yet";
  $("last").textContent = `${when} · ${s.autoDiscover ? `auto every ${s.discoverEvery < 60 ? `${s.discoverEvery} min` : "hour"}` : "background search off"}`;
}

async function renderSettings() {
  const s = await getSettings();
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-k]")) {
    const v = s[el.dataset.k as keyof ExtSettings];
    if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = !!v;
    else el.value = String(v);
  }
  // The background owns the source list (bundling it here would pull every scraper into the popup).
  const list = ((await chrome.runtime.sendMessage({ type: "sources" })) ?? []) as SourceInfo[];
  $("sources").replaceChildren(
    ...(Object.keys(REGIONS) as Region[]).flatMap((r) => {
      const inRegion = list.filter((x) => x.region === r);
      if (!inRegion.length) return [];
      const head = document.createElement("div");
      head.className = "grp";
      head.textContent = REGIONS[r];
      return [
        head,
        ...inRegion.map(({ id, name }) => {
          const label = document.createElement("label");
          label.className = "chip";
          const box = document.createElement("input");
          box.type = "checkbox";
          box.checked = !s.skipSources.includes(id);
          box.dataset.source = id;
          label.append(box, name);
          return label;
        }),
      ];
    }),
  );
}

let savedTimer: ReturnType<typeof setTimeout> | undefined;
async function persist(patch: Partial<ExtSettings>) {
  await saveSettings(patch);
  $("saved").classList.add("show");
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => $("saved").classList.remove("show"), 1200);
}

$("settingsView").addEventListener("change", (e) => {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  if (el.dataset.source) {
    const skip = [...document.querySelectorAll<HTMLInputElement>("[data-source]")].filter((b) => !b.checked).map((b) => b.dataset.source!);
    return void persist({ skipSources: skip });
  }
  const k = el.dataset.k as keyof ExtSettings | undefined;
  if (!k) return;
  void persist({ [k]: el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : Number(el.value) } as Partial<ExtSettings>);
});

$("toSettings").addEventListener("click", async () => {
  view = "settings";
  msg("");
  await renderSettings();
  await show();
});
$("toHome").addEventListener("click", async () => {
  view = "home";
  await show();
});

$("login").addEventListener("submit", async (e) => {
  e.preventDefault();
  await chrome.storage.local.set({ server: $<HTMLInputElement>("server").value.trim().replace(/\/+$/, ""), token: "" });
  msg("Signing in…");
  const r = await call("login", "POST", { username: $<HTMLInputElement>("username").value, password: $<HTMLInputElement>("password").value });
  if (!r.ok) return msg(String(r.data.error ?? "Sign in failed"));
  await chrome.storage.local.set({ token: r.data.token, user: $<HTMLInputElement>("username").value.trim().toLowerCase() });
  msg("");
  await show();
});

// The site connects the extension by itself once it loads (components/extension.tsx), so just open it.
$("connect").addEventListener("click", async () => {
  const { server } = await chrome.storage.local.get("server");
  chrome.tabs.create({ url: `${String(server || DEFAULT_SERVER).replace(/\/+$/, "")}/searches` });
  window.close();
});

$("logout").addEventListener("click", async () => {
  await chrome.storage.local.set({ token: "" });
  view = "home";
  msg("Signed out.");
  await show();
});

$("dash").addEventListener("click", async (e) => {
  e.preventDefault();
  const { server } = await chrome.storage.local.get("server");
  chrome.tabs.create({ url: String(server || DEFAULT_SERVER) });
});

/** Ask the tab's content script; inject it first if the tab was open before the extension was installed. */
async function toTab(type: "fill" | "save") {
  msg("Working…");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return msg("No active tab");
  // Every frame: embedded application forms live in iframes.
  if (type === "fill") return msg(String(((await chrome.runtime.sendMessage({ type: "fillAll", tabId: tab.id })) as { text?: string })?.text ?? "Could not fill"));
  const ask = () => chrome.tabs.sendMessage(tab.id, { type }) as Promise<{ text: string }>;
  try {
    msg((await ask()).text);
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["content.js"] });
      msg((await ask()).text);
    } catch (err) {
      msg(`Can't run on this page: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

$("fill").addEventListener("click", () => toTab("fill"));
$("save").addEventListener("click", () => toTab("save"));
$("n").addEventListener("change", () => void saveSettings({ queueCount: Number($<HTMLSelectElement>("n").value) }));
$("queue").addEventListener("click", async () => {
  msg("Opening…");
  const r = (await chrome.runtime.sendMessage({ type: "queue", n: Number($<HTMLSelectElement>("n").value) })) as { text?: string; data?: { error?: string } };
  msg(r.text ?? r.data?.error ?? "Failed");
});
async function renderApplying() {
  const { applyQueue } = (await chrome.storage.local.get("applyQueue")) as { applyQueue?: { jobs: unknown[]; total: number; skipped?: unknown[] } };
  $("applyingCard").hidden = !applyQueue;
  if (applyQueue) $("applyingText").textContent = `${applyQueue.total - applyQueue.jobs.length} of ${applyQueue.total} opened${applyQueue.skipped?.length ? ` · ${applyQueue.skipped.length} need you` : ""}.`;
}
$("stopApply").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "applyStop" });
  msg("Stopped. No more tabs will open.");
});
chrome.storage.onChanged.addListener((c: Record<string, unknown>, area: string) => {
  if (area === "local" && c.applyQueue) void renderApplying();
});
void renderApplying();
$("discover").addEventListener("click", async () => {
  const btn = $<HTMLButtonElement>("discover");
  btn.disabled = true;
  msg("Finding jobs in this browser… this can take a few minutes. You can close this popup.");
  try {
    const r = (await chrome.runtime.sendMessage({ type: "discover" })) as { text?: string; data?: { error?: string } };
    msg(r.text ?? r.data?.error ?? "Failed");
  } finally {
    btn.disabled = false;
    await renderStatus();
  }
});

void show();

export {};
