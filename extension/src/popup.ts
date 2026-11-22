// Not imported from background.ts: that would bundle its message listener into the popup too.
const DEFAULT_SERVER = "http://localhost:3100";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const msg = (t: string) => ($("msg").textContent = t);

async function call(path: string, method = "GET", body?: unknown) {
  return (await chrome.runtime.sendMessage({ type: "api", path, method, body })) as { ok: boolean; status: number; data: Record<string, unknown> };
}

async function show() {
  const { token, server } = await chrome.storage.local.get(["token", "server"]);
  $<HTMLInputElement>("server").value = server || DEFAULT_SERVER;
  const me = token ? await call("me") : null;
  const signedIn = !!me?.ok;
  $("login").hidden = signedIn;
  $("main").hidden = !signedIn;
  if (signedIn) $("who").textContent = `Signed in as ${me!.data.username}`;
  else if (me && me.status !== 401) msg(String(me.data.error ?? "Can't reach the server"));
}

$("login").addEventListener("submit", async (e) => {
  e.preventDefault();
  await chrome.storage.local.set({ server: $<HTMLInputElement>("server").value.trim().replace(/\/+$/, ""), token: "" });
  const r = await call("login", "POST", { username: $<HTMLInputElement>("username").value, password: $<HTMLInputElement>("password").value });
  if (!r.ok) return msg(String(r.data.error ?? "Sign in failed"));
  await chrome.storage.local.set({ token: r.data.token });
  msg("");
  await show();
});

$("logout").addEventListener("click", async () => {
  await chrome.storage.local.set({ token: "" });
  await show();
});

/** Ask the tab's content script; inject it first if the tab was open before the extension was installed. */
async function toTab(type: "fill" | "save") {
  msg("Working…");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return msg("No active tab");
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
$("queue").addEventListener("click", async () => {
  msg("Opening…");
  const r = (await chrome.runtime.sendMessage({ type: "queue", n: Number($<HTMLSelectElement>("n").value) })) as { text?: string; data?: { error?: string } };
  msg(r.text ?? r.data?.error ?? "Failed");
});
$("discover").addEventListener("click", async () => {
  msg("Finding jobs in this browser… (a few minutes)");
  const r = (await chrome.runtime.sendMessage({ type: "discover" })) as { text?: string; data?: { error?: string } };
  msg(r.text ?? r.data?.error ?? "Failed");
});
$("save").addEventListener("click", () => toTab("save"));

void show();

export {};
