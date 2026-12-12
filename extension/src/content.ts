import { classifyField, DEMOGRAPHIC_KEYS, NEVER_AI_KEYS, pickOption, strongMatch, valueFor, type Bundle, type FieldKey } from "@/lib/apply/match";
import { DEFAULTS, getSettings, type ExtSettings } from "./settings";

/** Read once per page and kept fresh, so the MutationObserver never waits on storage. */
let settings: ExtSettings = DEFAULTS;
let auth = { token: "", server: "http://localhost:3100" };
const loadAuth = () =>
  chrome.storage.local.get(["token", "server"]).then((s: { token?: string; server?: string }) => {
    auth = { token: String(s.token || ""), server: String(s.server || "http://localhost:3100") };
  });
chrome.storage.onChanged.addListener((c: Record<string, { newValue?: unknown }>, area: string) => {
  if (area !== "local") return;
  if (c.settings?.newValue) settings = { ...DEFAULTS, ...(c.settings.newValue as ExtSettings) };
  void (c.token || c.server ? loadAuth() : Promise.resolve()).then(() => {
    if (!widgetAllowed()) document.getElementById("jobingo-widget-host")?.remove();
    else if (looksLikeJobPage()) mountWidget();
  });
});

/**
 * Fills application forms from the Jobingo profile. Order per field: profile/facts (free) → answer bank + ONE batched
 * AI call on the server for everything left. The Fill button never submits: the user reviews and clicks submit.
 * Only "Auto apply all" tabs submit, after a countdown the user can cancel (and never while the server runs DRY_RUN).
 * On submit, answers the user typed or changed are learned back into the answer bank.
 */

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

interface Field {
  /** Single control, or every radio in a group. */
  els: Control[];
  kind: "text" | "textarea" | "select" | "radio" | "file" | "combobox" | "checkbox" | "checkboxes";
  label: string;
  key: FieldKey | null;
  options: string[];
  required: boolean;
}

interface BundleRes extends Bundle {
  cvs: { id: number; label: string }[];
  /** Server runs with DRY_RUN: Auto apply all stops before Submit. */
  dryRun?: boolean;
}

const ATS_HOSTS = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|smartrecruiters\.com|workable\.com)$|^smartapply\.indeed\.com$/;
/** Self-ID questions: never sent to AI; without a saved fact we choose "decline" (or leave it to the user). */
const DEMOGRAPHIC = new Set<FieldKey>(DEMOGRAPHIC_KEYS);
const PROFILE_KEYS = new Set<FieldKey>(["firstName", "lastName", "fullName", "email", "phone", "location", "city", "country", "linkedin", "github", "portfolio", "website", "resume"]);
/** Never learned into the answer bank: profile fields, and cover letters (each one is written for its own job). */
const NOT_LEARNED = new Set<FieldKey>([...PROFILE_KEYS, "coverLetter"]);

// ── messaging ──────────────────────────────────────────────────────────────

function send<T = unknown>(msg: Record<string, unknown>): Promise<{ ok: boolean; status: number; data: T } & Record<string, unknown>> {
  return new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve));
}
const api = <T = unknown>(path: string, method = "GET", body?: unknown) => send<T>({ type: "api", path, method, body });

// ── field discovery ────────────────────────────────────────────────────────

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").replace(/\s*\*\s*$/, "").trim();

function visible(el: Element): boolean {
  const r = (el as HTMLElement).getBoundingClientRect();
  const style = getComputedStyle(el);
  // File inputs are often visually hidden behind a styled button; keep them.
  if ((el as HTMLInputElement).type === "file") return style.display !== "none" || !!el.closest("label");
  return r.width > 0 && r.height > 0 && style.visibility !== "hidden" && style.display !== "none";
}

function textById(ids: string | null): string {
  return (ids ?? "")
    .split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
}

/** Question text around a control: label[for], wrapping label, aria, then the nearest container's own text. */
function labelFor(el: Element): string {
  const id = el.getAttribute("id");
  if (id) {
    const l = document.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (l && clean(l.textContent)) return clean(l.textContent);
  }
  const wrap = el.closest("label");
  if (wrap && clean(wrap.textContent)) return clean(wrap.textContent);
  const aria = clean(textById(el.getAttribute("aria-labelledby"))) || clean(el.getAttribute("aria-label"));
  if (aria) return aria;
  return containerQuestion(el);
}

/** Walk up a few levels until a container has text of its own (Lever .application-label, Ashby, Workday). */
function containerQuestion(el: Element): string {
  let node: Element | null = el.parentElement;
  for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
    const legend = node.querySelector(":scope > legend, :scope > label, :scope > [class*='label' i], :scope > [class*='question' i]");
    if (legend && clean(legend.textContent)) return clean(legend.textContent).slice(0, 300);
    const own = [...node.childNodes]
      .filter((n) => n.nodeType === Node.TEXT_NODE || (n instanceof HTMLElement && !n.querySelector("input,select,textarea") && !/^(input|select|textarea|button)$/i.test(n.tagName)))
      .map((n) => n.textContent ?? "")
      .join(" ");
    if (clean(own).length > 2) return clean(own).slice(0, 300);
  }
  return "";
}

function radioGroupLabel(radios: HTMLInputElement[]): string {
  const fs = radios[0].closest("fieldset");
  const legend = fs?.querySelector("legend");
  if (legend && clean(legend.textContent)) return clean(legend.textContent);
  const rg = radios[0].closest("[role=radiogroup]");
  const aria = rg && (clean(textById(rg.getAttribute("aria-labelledby"))) || clean(rg.getAttribute("aria-label")));
  if (aria) return aria;
  // Common ancestor of all radios, then the text before the options.
  let anc: Element | null = radios[0].parentElement;
  while (anc && !radios.every((r) => anc!.contains(r))) anc = anc.parentElement;
  return anc ? containerQuestion(anc) || clean(anc.textContent).slice(0, 200) : "";
}

function optionLabel(r: HTMLInputElement): string {
  return clean(labelFor(r)) || r.value;
}

export function collectFields(root: ParentNode = document): Field[] {
  const out: Field[] = [];
  const radios = new Map<string, HTMLInputElement[]>();
  const boxes = new Map<unknown, HTMLInputElement[]>();
  const controls = root.querySelectorAll<Control>("input, select, textarea");
  for (const el of controls) {
    if (el.disabled || el.closest("#jobingo-widget-host")) continue;
    const type = (el.getAttribute("type") ?? "text").toLowerCase();
    if (el instanceof HTMLInputElement && /^(hidden|submit|button|image|reset|search|password)$/.test(type)) continue;
    // Validation dummies (react-select's hidden "required" input) aren't questions.
    if (!visible(el) || (el.getAttribute("aria-hidden") === "true" && el.tabIndex < 0)) continue;
    if (el instanceof HTMLInputElement && type === "radio") {
      const k = el.name || `__${out.length}`;
      radios.set(k, [...(radios.get(k) ?? []), el]);
      continue;
    }
    if (el instanceof HTMLInputElement && type === "checkbox") {
      // One question = boxes sharing a name, or (Ashby) boxes with their own names inside one fieldset.
      const box = el.closest("fieldset, [role=group]");
      const k = box && box.querySelectorAll("input[type=checkbox]").length > 1 ? box : el.name || el;
      boxes.set(k, [...(boxes.get(k) ?? []), el]);
      continue;
    }
    const label = labelFor(el);
    const kind: Field["kind"] =
      el instanceof HTMLSelectElement ? "select" : el instanceof HTMLTextAreaElement ? "textarea" : type === "file" ? "file" : type === "checkbox" ? "checkbox" : el.getAttribute("role") === "combobox" ? "combobox" : "text";
    const options = el instanceof HTMLSelectElement ? [...el.options].map((o) => clean(o.text)).filter(Boolean) : [];
    out.push({
      els: [el],
      kind,
      label,
      options,
      required: el.required || el.getAttribute("aria-required") === "true" || /\*\s*$/.test(label),
      key: classifyField({ label, name: el.getAttribute("name"), id: el.id, placeholder: el.getAttribute("placeholder"), type, autocomplete: el.getAttribute("autocomplete"), options }),
    });
  }
  for (const group of radios.values()) {
    const label = radioGroupLabel(group);
    const options = group.map(optionLabel);
    out.push({ els: group, kind: "radio", label, options, required: group.some((r) => r.required) || /\*\s*$/.test(label), key: classifyField({ label, name: group[0].name, options }) });
  }
  for (const group of boxes.values()) {
    // A lone box (consent, "I am over 18") is never ticked for you: it's only marked when required.
    const single = group.length === 1;
    const label = single ? clean(labelFor(group[0])) || radioGroupLabel(group) : radioGroupLabel(group);
    const raw = single ? group[0].closest("label")?.textContent ?? label : label;
    out.push({ els: group, kind: single ? "checkbox" : "checkboxes", label, options: single ? [] : group.map(optionLabel), required: group.some((r) => r.required) || /\*/.test(raw), key: single ? null : classifyField({ label, options: group.map(optionLabel) }) });
  }
  // Button-style choices (role=radio, Workable-style Yes/No buttons with aria-pressed) are radio groups too.
  const choices = new Map<Element, HTMLElement[]>();
  for (const b of root.querySelectorAll<HTMLElement>("[role=radio]:not(input), button[aria-pressed]")) {
    const g = b.closest("[role=radiogroup]") ?? b.parentElement;
    if (g && visible(b) && !b.closest("#jobingo-widget-host, #jobingo-auto")) choices.set(g, [...(choices.get(g) ?? []), b]);
  }
  for (const [g, els] of choices) {
    if (els.length < 2) continue;
    const label = clean(textById(g.getAttribute("aria-labelledby"))) || clean(g.getAttribute("aria-label")) || containerQuestion(g);
    const options = els.map((e) => clean(e.textContent) || clean(e.getAttribute("aria-label")));
    const required = g.getAttribute("aria-required") === "true" || /\*/.test(textById(g.getAttribute("aria-labelledby")));
    out.push({ els: els as unknown as Control[], kind: "radio", label, options, required, key: classifyField({ label, options }) });
  }
  return out.filter((f) => f.label || f.key);
}

// ── setting values (React/Vue safe) ────────────────────────────────────────

function setNative(el: Control, value: string, blur = true) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  // The native setter bypasses React's value tracker, so React sees a change and fires onChange.
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  for (const t of blur ? ["input", "change", "blur"] : ["input"]) el.dispatchEvent(new Event(t, { bubbles: true }));
}

/** react-select shows the chosen value in a sibling element; its <input> stays empty. */
const comboValue = (el: Control) => clean(el.closest("[class*=control]")?.querySelector("[class*=single-value], [class*=singleValue], [class*=multi-value], [class*=multiValue]")?.textContent);

const isEmpty = (f: Field) =>
  f.kind === "checkbox" || f.kind === "checkboxes" || f.kind === "radio" ? !f.els.some(isOn) : f.kind === "combobox" ? !comboValue(f.els[0]) && !clean(f.els[0].value) : f.kind === "file" ? !(f.els[0] as HTMLInputElement).files?.length : f.kind === "select" ? (f.els[0] as HTMLSelectElement).selectedIndex <= 0 || !clean((f.els[0] as HTMLSelectElement).value) : !clean(f.els[0].value);

/** Chosen: a checked input, or a button-style choice (role=radio, aria-pressed). */
const isOn = (el: Element) => (el as HTMLInputElement).checked === true || el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-pressed") === "true";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Options of an open combobox: its aria-controls listbox, else any visible [role=option]. */
function comboOptions(el: HTMLInputElement): HTMLElement[] {
  const list = document.getElementById(el.getAttribute("aria-controls") ?? "") ?? document.getElementById(el.getAttribute("aria-owns") ?? "");
  return [...(list ?? document).querySelectorAll<HTMLElement>("[role=option]")].filter((o) => visible(o) && o.getAttribute("aria-disabled") !== "true");
}

function openCombo(el: HTMLInputElement) {
  el.focus();
  el.closest<HTMLElement>("[class*=control]")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
  el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", keyCode: 40, bubbles: true }));
}

const closeCombo = (el: HTMLInputElement) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));

async function waitOptions(el: HTMLInputElement, ms: number): Promise<HTMLElement[]> {
  for (let t = 0; t < ms; t += 100) {
    await sleep(100);
    const o = comboOptions(el);
    if (o.length) return o;
  }
  return [];
}

/** Ask main-world.ts (React fiber access) to act on a react-select. Null = not a react-select / no answer. */
async function bridge(el: HTMLInputElement, req: { op: "options" | "select"; value?: string; query?: string }, ms = 6000): Promise<Record<string, unknown> | null> {
  el.removeAttribute("data-jobingo-res");
  el.setAttribute("data-jobingo-req", JSON.stringify(req));
  el.dispatchEvent(new Event("jobingo-combo", { bubbles: true }));
  for (let t = 0; t < ms; t += 50) {
    const raw = el.getAttribute("data-jobingo-res");
    if (raw) {
      el.removeAttribute("data-jobingo-res");
      const res = JSON.parse(raw) as Record<string, unknown>;
      return res.noInstance ? null : res;
    }
    await sleep(50);
  }
  return null;
}

/** Option texts of a closed combobox. Async lists (cities, schools) return []. */
async function readComboOptions(el: HTMLInputElement): Promise<string[]> {
  const viaReact = await bridge(el, { op: "options" }, 500);
  if (viaReact) return (viaReact.options as string[]) ?? [];
  openCombo(el);
  const opts = (await waitOptions(el, 600)).map((o) => clean(o.textContent)).slice(0, 60);
  closeCombo(el);
  return opts;
}

/** react-select & co: open and pick from the full list; else type to filter (async lists), then pick. */
async function fillCombobox(el: HTMLInputElement, value: string, key: FieldKey | null): Promise<boolean> {
  const tryPick = (opts: HTMLElement[]) => {
    // Only the same thing, never a shared word ("University of X" for "Y University").
    const pick = pickOption(value, opts.map((o) => clean(o.textContent)), key);
    const hit = pick && strongMatch(value, pick) ? opts.find((o) => clean(o.textContent) === pick) : undefined;
    hit?.click();
    return !!hit;
  };
  const viaReact = await bridge(el, { op: "select", value, query: value.split(",")[0].trim().slice(0, 40) });
  if (viaReact) return !!viaReact.chosen;
  openCombo(el);
  if (tryPick(await waitOptions(el, 600))) return true;
  // Type a short query: long values rarely match an autocomplete's own wording ("Austin, TX, United States").
  setNative(el, value.split(",")[0].trim().slice(0, 40), false);
  if (tryPick(await waitOptions(el, 3000))) return true;
  setNative(el, "", false);
  closeCombo(el);
  return false;
}

/** Fill one field with a value. Returns true if something was set. */
async function apply(f: Field, value: string): Promise<boolean> {
  if (f.kind === "checkbox") return false;
  if (f.kind === "checkboxes") {
    const picks = value.split(/[,;|\n]/).map((v) => pickOption(v.trim(), f.options, f.key)).filter((p): p is string => !!p);
    for (const p of new Set(picks)) if (!isOn(f.els[f.options.indexOf(p)])) (f.els[f.options.indexOf(p)] as HTMLInputElement).click();
    return picks.length > 0;
  }
  if (f.kind === "radio") {
    const pick = pickOption(value, f.options, f.key);
    const idx = pick ? f.options.indexOf(pick) : -1;
    if (idx < 0) return false;
    (f.els[idx] as HTMLInputElement).click();
    return true;
  }
  if (f.kind === "select") {
    const sel = f.els[0] as HTMLSelectElement;
    const pick = pickOption(value, [...sel.options].map((o) => clean(o.text)), f.key);
    const opt = [...sel.options].find((o) => clean(o.text) === pick);
    if (!opt) return false;
    setNative(sel, opt.value);
    return true;
  }
  if (f.kind === "combobox") return fillCombobox(f.els[0] as HTMLInputElement, value, f.key);
  setNative(f.els[0], value);
  return true;
}

function mark(f: Field, state: "filled" | "missing") {
  const group = f.kind === "radio" || f.kind === "checkboxes";
  for (const el of group ? f.els.slice(0, 1).map((e) => e.closest("fieldset") ?? e.parentElement ?? e) : f.kind === "checkbox" ? f.els.map((e) => e.closest("label") ?? e) : f.els) {
    (el as HTMLElement).style.outline = state === "filled" ? "2px solid #34d399" : "2px solid #f59e0b";
    (el as HTMLElement).style.outlineOffset = "2px";
    (el as HTMLElement).dataset.jobingo = state;
  }
}

// ── page context ───────────────────────────────────────────────────────────

function jsonLdBlobs(): string[] {
  return [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? "").filter(Boolean);
}

/** Title/company/description of the job on this page, best effort. */
function jobContext(): { title: string; company: string; location: string; description: string } {
  for (const blob of jsonLdBlobs()) {
    try {
      const o = JSON.parse(blob);
      const posting = [o, ...(o["@graph"] ?? [])].find((x) => x?.["@type"] === "JobPosting");
      if (posting) {
        const div = document.createElement("div");
        div.innerHTML = String(posting.description ?? "");
        return { title: String(posting.title ?? ""), company: String(posting.hiringOrganization?.name ?? ""), location: "", description: clean(div.textContent).slice(0, 4000) };
      }
    } catch {
      // ignore
    }
  }
  const q = (sel: string) => clean(document.querySelector(sel)?.textContent);
  const host = location.hostname;
  const company =
    q(".job-details-jobs-unified-top-card__company-name, .topcard__org-name-link, [data-testid='inlineHeader-companyName'], [data-company-name], .company-name") ||
    (/lever\.co$|greenhouse\.io$|ashbyhq\.com$/.test(host) ? location.pathname.split("/").filter(Boolean)[0] ?? "" : "") ||
    clean(document.querySelector('meta[property="og:site_name"]')?.getAttribute("content"));
  const title = q("h1") || clean(document.querySelector('meta[property="og:title"]')?.getAttribute("content")) || document.title;
  const loc = q(".job-details-jobs-unified-top-card__bullet, .topcard__flavor--bullet, [data-testid='inlineHeader-companyLocation'], .location");
  const main = document.querySelector("main, [role=main], #content, .content") ?? document.body;
  return { title, company, location: loc, description: clean((main as HTMLElement).innerText).slice(0, 4000) };
}

// ── fill ───────────────────────────────────────────────────────────────────

let bundle: BundleRes | null = null;
let filledOnce = false;
let filling = false;
/** What Jobingo put in each control, so on submit only answers the user typed or changed are learned as theirs. */
const autoFilled = new WeakMap<Element, string>();

async function loadBundle(): Promise<string | null> {
  if (bundle) return null;
  const r = await api<BundleRes & { error?: string }>("bundle");
  if (!r?.ok) return r?.data?.error ?? "Sign in from the Jobingo popup first";
  bundle = r.data;
  return null;
}

/** The Jobingo job this tab was opened for (Apply button, Open and fill, Auto apply all), if any. */
let tabJobId: number | null | undefined;
const getTabJob = async () => (tabJobId ??= ((await send<never>({ type: "tabJob" }).catch(() => null)) as { jobId?: number } | null)?.jobId ?? null);

/** "2026-12-01" if the user already applied to this job (asked once per page). */
let appliedOn: string | null | undefined;
async function alreadyApplied(): Promise<string | null> {
  if (appliedOn !== undefined) return appliedOn;
  const jobId = await getTabJob();
  const r = await api<{ appliedAt: string | null }>(`applied?url=${encodeURIComponent(location.href)}${jobId ? `&jobId=${jobId}` : ""}`);
  appliedOn = r?.ok && r.data.appliedAt ? new Date(r.data.appliedAt).toLocaleDateString() : null;
  return appliedOn;
}

export interface FillResult {
  filled: number;
  missing: number;
  note?: string;
  error?: string;
}

const describeFill = (r: FillResult) =>
  r.error && !r.filled
    ? r.error
    : `${r.note ? `${r.note} ` : ""}Filled ${r.filled} field${r.filled === 1 ? "" : "s"}${r.missing ? `, ${r.missing} need you (amber)` : ""}. Review, then submit yourself.`;

export async function fillPage(): Promise<string> {
  return describeFill(await fillFrame());
}

/** Fill this frame. Frames without a form answer at once (no server calls), so the background can ask every frame. */
async function fillFrame(): Promise<FillResult> {
  if (filling) return { filled: 0, missing: 0, error: "Already filling" };
  if (window.top !== window && collectFields().length < 2) return { filled: 0, missing: 0 };
  filling = true;
  try {
    const err = await loadBundle();
    if (err) return { filled: 0, missing: 0, error: err };
    const b = bundle!;
    const on = await alreadyApplied();
    const note = on ? `You applied to this on ${on}.` : undefined;
    const fields = collectFields().filter(isEmpty);
    const job = jobContext();
    let filled = 0;
    const unknown: Field[] = [];
    const done = (f: Field) => {
      filled++;
      mark(f, "filled");
      autoFilled.set(f.els[0], currentValue(f));
    };
    for (const f of fields) {
      if (f.kind === "checkbox") continue; // consent / acknowledgement boxes are the user's call (marked below if required)
      // One tailored cover letter per job (cached on the server), for the text box or as a file. Auto apply never writes one.
      const letter = f.key === "coverLetter" && settings.useAi && !auto ? await coverLetterFor(job) : null;
      if (f.kind === "file") {
        if (f.key === "resume" && settings.attachCv && (await attachCv(f.els[0] as HTMLInputElement, job))) done(f);
        if (letter) {
          attachFile(f.els[0] as HTMLInputElement, new File([letter], `Cover letter - ${job.company || "application"}.txt`, { type: "text/plain" }));
          done(f);
        }
        continue;
      }
      const v = (f.key ? valueFor(f.key, b, { label: f.label, jobLocation: job.location }) : null) ?? letter;
      if (v && (await apply(f, v))) done(f);
      else if (f.key && DEMOGRAPHIC.has(f.key)) {
        if (await apply(f, "Decline to answer")) done(f);
      } else if (f.label && !(f.key && NEVER_AI_KEYS.includes(f.key)) && f.key !== "coverLetter") unknown.push(f);
    }
    // Comboboxes hide their options until opened; read them so the AI must pick a real one.
    for (const f of unknown) if (f.kind === "combobox" && !f.options.length) f.options = await readComboOptions(f.els[0] as HTMLInputElement);
    if (unknown.length) {
      const r = await api<{ answers: Record<string, string> }>("answer", "POST", {
        questions: unknown.slice(0, 60).map((f) => ({ question: f.label, type: f.kind, options: f.options.length ? f.options : undefined })),
        job,
        // Auto apply submits unseen, so it asks the person instead of guessing.
        noAi: !settings.useAi || auto,
      });
      const answers = r?.ok ? r.data.answers : {};
      for (const f of unknown) {
        const v = answers[f.label];
        if (v && (await apply(f, v))) done(f);
      }
    }
    filledOnce = true;
    // Everything required that is still empty, counted fresh (not stale marks from an earlier fill).
    const need = collectFields().filter((f) => f.required && isEmpty(f));
    for (const f of need) mark(f, "missing");
    return { filled, missing: need.length, note };
  } finally {
    filling = false;
  }
}
// The background asks every frame of a tab through this (embedded forms live in iframes).
(globalThis as { __jobingoFill?: () => Promise<FillResult> }).__jobingoFill = fillFrame;

let attachedCvId: number | null = null;

let letterP: Promise<string | null> | null = null;
const coverLetterFor = (job: { title: string; company: string; description: string }) =>
  (letterP ??= api<{ text: string | null }>("cover-letter", "POST", { job }).then((r) => (r?.ok ? r.data.text : null)));

function attachFile(input: HTMLInputElement, file: File) {
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  for (const t of ["input", "change"]) input.dispatchEvent(new Event(t, { bubbles: true }));
}

async function attachCv(input: HTMLInputElement, job: { title: string; description: string }): Promise<boolean> {
  const pick = await api<{ pick: { cvId: number } | null }>("pick-cv", "POST", { title: job.title, description: job.description });
  const cvId = pick?.ok ? pick.data.pick?.cvId : bundle?.cvs[0]?.id;
  if (!cvId) return false;
  const file = (await send({ type: "cv", id: cvId })) as unknown as { ok: boolean; base64: string; mime: string; filename: string };
  if (!file?.ok) return false;
  const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
  attachFile(input, new File([bytes], file.filename, { type: file.mime }));
  attachedCvId = cvId;
  return true;
}

// ── learn from what the user submitted ─────────────────────────────────────

function currentValue(f: Field): string {
  if (f.kind === "radio" || f.kind === "checkboxes") return f.options.filter((_, i) => isOn(f.els[i])).join(", ");
  if (f.kind === "checkbox") return isOn(f.els[0]) ? "Yes" : "";
  if (f.kind === "select") {
    const s = f.els[0] as HTMLSelectElement;
    return s.selectedIndex > 0 ? clean(s.options[s.selectedIndex].text) : "";
  }
  if (f.kind === "combobox") return comboValue(f.els[0]) || clean(f.els[0].value);
  return f.kind === "file" ? "" : clean(f.els[0].value);
}

let reported = false;

/** Reads the form now (it disappears once sent) and returns the function that learns the answers and records the application. */
function snapshot(status: "submitted" | "filled" = "submitted", dryRun = false) {
  const fields = collectFields();
  const typed = (f: Field) => autoFilled.get(f.els[0]) !== currentValue(f);
  // Only what the user typed or changed is theirs; what Jobingo filled already lives in the profile / answer bank.
  const pairs = fields
    .filter((f) => f.label && f.kind !== "file" && f.kind !== "checkbox" && !(f.key && NOT_LEARNED.has(f.key)) && typed(f))
    .map((f) => ({ question: f.label, answer: currentValue(f) }))
    .filter((p) => p.answer);
  const job = jobContext();
  const body = {
    url: location.href,
    title: job.title.slice(0, 300),
    company: job.company.slice(0, 200),
    status,
    dryRun,
    cvId: attachedCvId,
    jobId: tabJobId ?? undefined,
    fields: fields
      .filter((f) => f.kind !== "file")
      .map((f) => ({ label: f.label.slice(0, 500), value: currentValue(f).slice(0, 5000), source: f.key && PROFILE_KEYS.has(f.key) ? "profile" : typed(f) ? "user" : "auto" }))
      .slice(0, 200),
  };
  return () => {
    if (pairs.length && !dryRun) void api("answers", "POST", { pairs: pairs.slice(0, 100) });
    void api("applications", "POST", body);
  };
}

function onSubmit() {
  if (auto) {
    if (held) record(); // auto apply paused: the person submits it themselves
    return;
  }
  if (!filledOnce || reported) return;
  reported = true;
  void chrome.runtime.sendMessage({ type: "submitted" });
  snapshot()();
}

document.addEventListener("submit", onSubmit, true);
document.addEventListener(
  "click",
  (e) => {
    const btn = (e.target as Element | null)?.closest?.("button, input[type=submit], [role=button]");
    if (btn && /^(submit|submit application|send application|apply|finish|complete)/i.test(clean(btn.textContent) || (btn as HTMLInputElement).value || "")) onSubmit();
  },
  true,
);

// ── auto apply: this tab was opened by "Auto apply all", so drive it to the end (fill, submit, report) ───
// Questions the answer bank doesn't know are never guessed: the person is asked in the banner, and what they type is learned.
// It submits only after a countdown listing the answers (Settings: "Pause before submit", on by default) that the
// person can cancel, never with a required or invalid field left, and never while the server runs DRY_RUN.

let auto = false;
let done = false;
let inForm = false;
let submitEvt = false;
let recorded = false;
let held = false;
let countdownAt = 0;
let pending: (() => void) | null = null;
let pendingAt = 0;
let lastAct = 0;
let lastAsk = "";
const startedAt = Date.now();
const tried = new Set<string>();
const PAUSE_MS = 10_000;

const FINAL = /^(submit|send application|apply(?! with)|finish|complete application|confirm)/i;
const NEXT = /^(next|continue|save (and|&) continue|review|proceed)/i;
const ENTRY = /^(apply(?! with)|easy apply|i'm interested)/i;
const SENT = /thank you for (applying|your (application|interest))|application (has been |was )?(submitted|received|sent)|successfully (submitted|applied)|received your application/i;
const BUTTONS = "button, input[type=submit], input[type=button], [role=button]";

const findBtn = (re: RegExp, sel = BUTTONS) =>
  [...document.querySelectorAll<HTMLElement>(sel)].find(
    (b) => visible(b) && !b.matches(":disabled, [aria-disabled=true]") && !b.closest("#jobingo-auto, #jobingo-widget-host") && re.test(clean(b.innerText || b.textContent) || (b as HTMLInputElement).value || ""),
  );

const record = () => {
  if (recorded) return;
  recorded = true;
  (pending ?? snapshot())();
};
document.addEventListener(
  "submit",
  () => {
    submitEvt = true;
    if (auto) record();
  },
  true,
);

function finish(reason?: string, linger?: number) {
  done = true;
  void send({ type: "autoDone", reason, linger });
}

/** What would stop the submit: a control the browser or page marks invalid, or a required question still empty. */
function firstBlocker(): string | null {
  const fields = collectFields();
  for (const el of document.querySelectorAll<Control>("input, select, textarea")) {
    if (el.disabled || el.type === "hidden" || el.closest("#jobingo-widget-host, #jobingo-auto") || (!visible(el) && el.type !== "file")) continue;
    if (el.matches(":invalid") || el.getAttribute("aria-invalid") === "true") return fields.find((f) => f.els.includes(el))?.label || labelFor(el) || el.name || "a required field";
  }
  return fields.find((f) => f.required && isEmpty(f))?.label ?? null;
}

function banner(text: string, answers?: string[]) {
  let el = document.getElementById("jobingo-auto");
  if (!el) {
    el = document.createElement("div");
    el.id = "jobingo-auto";
    el.setAttribute("role", "status");
    el.style.cssText = "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;display:flex;flex-wrap:wrap;gap:10px;align-items:center;max-width:min(640px,92vw);padding:8px 12px;border-radius:10px;background:#0c0c0c;color:#f0f0f2;border:1px solid #34d399;font:13px/1.35 system-ui,sans-serif;box-shadow:0 10px 28px -8px rgba(0,0,0,.6)";
    const btn = (label: string, onclick: () => void) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.style.cssText = "all:unset;cursor:pointer;padding:3px 9px;border-radius:999px;background:#242427;font-weight:600";
      b.onclick = onclick;
      return b;
    };
    const cancel = btn("Cancel submit", () => {
      held = true;
      countdownAt = 0;
      banner("paused. Review the form and submit it yourself when ready, or skip this job.");
    });
    cancel.id = "jobingo-cancel";
    const list = document.createElement("ul");
    list.style.cssText = "flex-basis:100%;margin:0;padding:6px 0 0 16px;max-height:40vh;overflow:auto;font-size:12px;color:#a3a3aa";
    el.append(document.createElement("span"), cancel, btn("Skip job", () => finish("skipped by you")), list);
    document.documentElement.append(el);
  }
  el.querySelector("span")!.textContent = `Jobingo: ${text}`;
  (el.querySelector("#jobingo-cancel") as HTMLElement).hidden = !answers;
  const list = el.querySelector("ul")!;
  list.hidden = !answers?.length;
  list.replaceChildren(...(answers ?? []).map((a) => Object.assign(document.createElement("li"), { textContent: a })));
}

/** One step of the driver, every 1.5s. Waits (never clicks twice) while the page reacts or the person answers. */
async function autoTick() {
  if (done || filling) return;
  if ((await send({ type: "autoMode" }))?.auto !== true) {
    // Stopped (or this tab is no longer the queue's): leave the form alone.
    done = true;
    document.getElementById("jobingo-auto")?.remove();
    return;
  }
  const now = Date.now();
  const top = window.top === window;
  if (pending || held) {
    if (submitEvt || SENT.test(document.body.innerText) || (pending && !collectFields().length && now - pendingAt > 2000)) {
      record();
      done = true;
      banner("submitted, next job in a moment");
      void send({ type: "autoDone" });
    } else if (pending && now - pendingAt > 12_000) banner("couldn't confirm the submit. Check the form (captcha? missing answer?) and submit it yourself, or skip.");
    return;
  }
  if ([...document.querySelectorAll("input[type=password]")].some(visible)) return void banner("sign in to continue, then I'll pick up.");
  const fields = collectFields();
  if (fields.length >= 3 || fields.some((f) => f.kind === "file")) inForm = true;
  if (!inForm) {
    if (!top) return;
    if (SENT.test(document.body.innerText)) return void (finish(), banner("already submitted"));
    const frame = [...document.querySelectorAll("iframe")].some((f) => f.offsetWidth > 300 && f.offsetHeight > 300);
    const entry = frame ? undefined : findBtn(ENTRY, `${BUTTONS}, a[href]`);
    if (entry && now - lastAct > 5000) {
      lastAct = now;
      banner("opening the application");
      // A link that opens a new tab would leave the queue's tab, so go there in this one.
      if (entry instanceof HTMLAnchorElement && entry.target === "_blank" && /^https?:/i.test(entry.href)) location.href = entry.href;
      else entry.click();
    } else if (now - startedAt > (frame ? 120_000 : 30_000)) finish("no application form found");
    else banner("looking for the application form");
    return;
  }
  const on = await alreadyApplied();
  if (on) return finish(`already applied on ${on}`);
  if (!findBtn(FINAL) && findBtn(NEXT)) return finish("multi-step application"); // several steps are left to the person
  const fresh = fields.filter((f) => isEmpty(f) && f.kind !== "checkbox" && !tried.has(f.label));
  if (fresh.length) {
    banner("filling");
    await fillPage();
    for (const f of fresh) tried.add(f.label);
    return;
  }
  const block = firstBlocker();
  if (block) {
    countdownAt = 0;
    banner(`needs your answer: "${block.slice(0, 80)}". Fill it in and I'll continue.`);
    if (lastAsk !== block) fields.find((f) => f.label === block)?.els[0].scrollIntoView({ block: "center" });
    lastAsk = block;
    return;
  }
  if (now - lastAct < 3000) return;
  const fin = findBtn(FINAL);
  if (!fin) {
    if (now - lastAct > 60_000 && now - startedAt > 60_000) finish("no submit button found");
    return;
  }
  const answers = collectFields()
    .filter((f) => f.kind !== "file" && currentValue(f))
    .map((f) => `${f.label.slice(0, 60)}: ${currentValue(f).slice(0, 80)}`);
  await loadBundle();
  if (bundle?.dryRun) {
    // The server runs with DRY_RUN: everything up to the click, never the click.
    snapshot("filled", true)();
    banner("dry run: would submit now. Nothing was sent (the server runs with DRY_RUN).", answers);
    (document.getElementById("jobingo-cancel") as HTMLElement).hidden = true;
    return finish("dry run: filled, not submitted", 8000);
  }
  if (settings.pauseBeforeSubmit) {
    countdownAt ||= now + PAUSE_MS;
    if (now < countdownAt) return banner(`submitting in ${Math.ceil((countdownAt - now) / 1000)}s. Check the answers below.`, answers);
  }
  lastAct = now;
  pending = snapshot();
  pendingAt = now;
  banner("submitting");
  fin.click();
}

void send({ type: "autoMode" }).then((r) => {
  if (r?.auto !== true) return;
  auto = true;
  setInterval(() => void autoTick().catch(() => {}), 1500);
});

// ── save job ───────────────────────────────────────────────────────────────

export async function saveJob(): Promise<string> {
  const meta = jobContext();
  const r = await api<{ title?: string; company?: string; error?: string }>("jobs", "POST", { url: location.href, jsonld: jsonLdBlobs().slice(0, 20), meta });
  return r?.ok ? `Saved: ${r.data.title} at ${r.data.company}` : (r?.data?.error ?? "Could not save this job");
}

// ── widget ─────────────────────────────────────────────────────────────────

/** Signed in, widget enabled, and not on Jobingo's own pages. */
function widgetAllowed(): boolean {
  if (!settings.showWidget || !auth.token) return false;
  try {
    return new URL(auth.server).origin !== location.origin;
  } catch {
    return true;
  }
}

function looksLikeJobPage(): boolean {
  if (ATS_HOSTS.test(location.hostname)) return true;
  if (/linkedin\.com$/.test(location.hostname) && location.pathname.startsWith("/jobs")) return true;
  if (/indeed\.com$/.test(location.hostname) && /viewjob|\/jobs|\/cmp/.test(location.pathname + location.search)) return true;
  if (jsonLdBlobs().some((b) => b.includes("JobPosting"))) return true;
  // Custom career sites: a real application form has a resume upload and lives on a job/apply URL.
  return (
    /apply|career|job|vacanc|position/i.test(location.href) &&
    !!document.querySelector('input[type="file"]') &&
    collectFields().filter((f) => f.kind !== "radio").length >= 3
  );
}

function mountWidget() {
  if (window.top !== window || document.getElementById("jobingo-widget-host")) return;
  const host = document.createElement("div");
  host.id = "jobingo-widget-host";
  host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647";
  const root = host.attachShadow({ mode: "open" });
  // @font-face is ignored inside shadow roots, so register the bundled Inter on the document.
  const font = new FontFace("Jobingo Inter", `url(${chrome.runtime.getURL("fonts/inter.woff2")})`, { weight: "100 900" });
  font.load().then((f) => document.fonts.add(f)).catch(() => {});
  root.innerHTML = `<style>
    :host{all:initial}
    .w{font:12px/1 "Jobingo Inter",ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased;color:#f0f0f2;position:relative;display:flex;flex-direction:column;align-items:flex-end}
    .bar{display:flex;align-items:center;gap:4px;background:#0c0c0c;border:1px solid #242427;border-radius:999px;padding:4px;box-shadow:0 10px 28px -8px rgba(0,0,0,.6)}
    .logo{width:20px;height:20px;flex:none;margin:0 2px 0 3px}
    button{font:inherit;border:1px solid transparent;border-radius:999px;padding:6px 11px;cursor:pointer;font-weight:600;transition:background .15s,border-color .15s,color .15s}
    button:active{transform:translateY(1px)}
    .p{background:#34d399;color:#03140e}.p:hover{background:#10b981}
    .s{background:#141415;color:#f0f0f2;border-color:#242427}.s:hover{background:#1e1e20;border-color:#36363a}
    .x{background:none;padding:4px 7px;color:#73737c;font-size:14px}.x:hover{color:#f0f0f2}
    .m{max-width:260px;margin-bottom:6px;font-size:12px;line-height:1.4;color:#a3a3aa;padding:7px 10px;border-radius:9px;background:#0c0c0c;border:1px solid #242427;border-left:2px solid #34d399}.m:empty{display:none}
    button:focus-visible{outline:2px solid #34d399;outline-offset:2px}
  </style><div class="w" role="region" aria-label="Jobingo"><div class="m" id="m" aria-live="polite"></div><div class="bar"><svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#34d399"/><path d="M19 8v11a5 5 0 0 1-10 0" fill="none" stroke="#03140e" stroke-width="3.5" stroke-linecap="round"/></svg><button id="f" class="p" title="Fill this application">Fill</button><button id="s" class="s" title="Save job to Jobingo">Save</button><button class="x" aria-label="Hide Jobingo on this page">×</button></div></div>`;
  const msg = root.getElementById("m")!;
  const run = async (fn: () => Promise<string>) => {
    msg.textContent = "Working…";
    msg.textContent = await fn().catch((e: unknown) => String(e));
  };
  // Through the background, so a form embedded in an iframe (Greenhouse on a company site) is filled too.
  root.getElementById("f")!.addEventListener("click", () => run(async () => String(((await send({ type: "fillAll" })) as { text?: string })?.text ?? "Could not fill")));
  root.getElementById("s")!.addEventListener("click", () => run(saveJob));
  root.querySelector(".x")!.addEventListener("click", () => host.remove());
  document.documentElement.appendChild(host);
}

// SPAs (LinkedIn, Workday) render late and change steps without navigation.
let timer: ReturnType<typeof setTimeout> | undefined;
new MutationObserver(() => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (widgetAllowed() && !document.getElementById("jobingo-widget-host") && looksLikeJobPage()) mountWidget();
    // Multi-step forms (Workday, Easy Apply): new empty fields after the first fill get filled too.
    if (settings.keepFilling && filledOnce && !filling && collectFields().some((f) => isEmpty(f) && !(f.els[0] as HTMLElement).dataset.jobingo)) void fillPage();
  }, 800);
}).observe(document.documentElement, { childList: true, subtree: true });
void Promise.all([getSettings(), loadAuth()]).then(([s]) => {
  settings = s;
  if (widgetAllowed() && looksLikeJobPage()) mountWidget();
});

chrome.runtime.onMessage.addListener((m: { type: string }, _s: unknown, reply: (r: unknown) => void) => {
  if (window.top !== window && m.type !== "fill") return;
  const p = m.type === "fill" ? fillPage() : m.type === "save" ? saveJob() : null;
  if (!p) return;
  p.then((text) => reply({ text }), (e: unknown) => reply({ text: String(e) }));
  return true;
});

// ── bridge to the Jobingo website ──────────────────────────────────────────
// On the configured server's own pages (top frame only), the site can see that the extension is installed and signed
// in, and start a search run here. Only same-window messages from that exact origin are accepted; the token never
// leaves the extension.
// The Jobingo site this build was downloaded from (the download route rewrites this URL to the server's own).
const HOME = "http://localhost:3100";
const originOf = (u: string) => {
  try {
    return new URL(u).origin;
  } catch {
    return "";
  }
};
/** The site this extension is signed in to. */
const onServer = () => window.top === window && originOf(auth.server) === location.origin;
/** Also its home site while signed out or pointed elsewhere, so that site can connect it in one go. */
const onJobingoSite = () => onServer() || (window.top === window && originOf(HOME) === location.origin);
const toPage = (msg: Record<string, unknown>) => onJobingoSite() && window.postMessage({ jobingo: "ext", ...msg }, location.origin);
type QueueData = { jobs: unknown[]; total: number; skipped?: unknown[] };
const queueState = (q?: QueueData) => ({ running: !!q, left: q?.jobs.length ?? 0, total: q?.total ?? 0, skipped: q?.skipped?.length ?? 0 });
const hello = async () => {
  const { applyQueue, discoverProgress, user } = (await chrome.storage.local.get(["applyQueue", "discoverProgress", "user"])) as { applyQueue?: QueueData; discoverProgress?: object; user?: string };
  const signedIn = !!auth.token && onServer();
  toPage({ type: "hello", version: chrome.runtime.getManifest().version, signedIn, user: signedIn ? (user ?? "") : "", queue: queueState(applyQueue) });
  if (signedIn && discoverProgress) toPage({ type: "progress", ...discoverProgress });
};
window.addEventListener("message", (e: MessageEvent) => {
  const d = e.data as { jobingo?: string; type?: string; id?: string; searchId?: number; jobId?: number; url?: string; jobs?: unknown; token?: unknown; user?: unknown } | null;
  if (e.source !== window || e.origin !== location.origin || d?.jobingo !== "page" || !onJobingoSite()) return;
  if (d.type === "ping") return void hello();
  // The signed-in site hands over a fresh token for its user: the extension now works for that account on this site.
  if (d.type === "connect" && typeof d.token === "string" && /^jbg_[\w-]{20,}$/.test(d.token) && typeof d.user === "string")
    return void chrome.storage.local.set({ server: location.origin, token: d.token, user: d.user });
  if (!onServer()) return;
  if (d.type === "applyAll" && auth.token && Array.isArray(d.jobs)) chrome.runtime.sendMessage({ type: "applyAll", jobs: d.jobs });
  else if (d.type === "applyStop" && auth.token) chrome.runtime.sendMessage({ type: "applyStop" });
  else if (d.type === "apply" && auth.token && typeof d.url === "string" && /^https?:\/\//i.test(d.url)) chrome.runtime.sendMessage({ type: "openFill", url: d.url, jobId: Number(d.jobId) || 1 });
  else if (d.type === "run" && auth.token)
    chrome.runtime.sendMessage({ type: "discover", searchId: typeof d.searchId === "number" ? d.searchId : undefined }, (r: { text?: string; data?: { error?: string } } | undefined) =>
      toPage({ type: "done", id: d.id, text: r?.text ?? r?.data?.error ?? "Finished" }),
    );
});
chrome.storage.onChanged.addListener((c: Record<string, { newValue?: unknown }>, area: string) => {
  if (area !== "local") return;
  if (!onServer() && !(c.token || c.server || c.user)) return;
  if (c.discoverProgress) toPage({ type: "progress", ...(c.discoverProgress.newValue as object) });
  if (c.applyQueue) toPage({ type: "queue", ...queueState(c.applyQueue.newValue as QueueData | undefined) });
  if (c.token || c.server || c.user) void loadAuth().then(hello);
});
void loadAuth().then(hello);
