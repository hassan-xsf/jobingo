import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { db, schema } from "@/db";
import { lookupAnswers } from "@/lib/answers";
import { classifyField, DEMOGRAPHIC_KEYS, neverAi, pickOption, strongMatch, valueFor, type Bundle, type FieldKey } from "@/lib/apply/match";
import { pickCv } from "@/lib/cv/pick";
import { env } from "@/lib/env";
import { answerQuestions, coverLetter, getBundle, getCvFile, lastSubmitted, notAttempted } from "@/lib/ext/api";
import { eachLimit, type JobDef } from "@/lib/pipeline/run-job";
import { getSetting } from "@/lib/settings";
import { linkUserJobs } from "@/lib/sources/store";

/**
 * Server-side auto-apply for ATS-hosted forms (Greenhouse, Lever, Ashby). Opt-in (Settings → apply.autoApplyEnabled).
 * Values come from profile → facts → answer bank; only required questions still empty go to ONE AI batch
 * (answerQuestions). Captchas are never solved: a visible one, or a challenge after submit, means "skipped,
 * finish via the extension". Dry run (default) fills and screenshots, never clicks submit.
 */

export type AutoStatus = "submitted" | "filled" | "skipped" | "failed";
export interface AutoResult {
  applicationId: number;
  status: AutoStatus;
  message: string;
}

export const SUPPORTED_ATS = ["greenhouse", "lever", "ashby"] as const;

// ── Pure helpers (tested in auto.check.ts) ──────────────────────────────────

/** The hosted application-form URL for a job, or null if it's not on a supported ATS. */
export function resolveTarget(job: { url: string; applyUrl: string | null; externalId: string | null; ats: string | null }): { ats: string; url: string } | null {
  for (const raw of [job.applyUrl, job.url]) {
    if (!raw) continue;
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      continue;
    }
    const parts = u.pathname.split("/").filter(Boolean);
    if (/(^|\.)lever\.co$/.test(u.hostname) && parts.length >= 2) return { ats: "lever", url: `https://jobs.lever.co/${parts[0]}/${parts[1]}/apply` };
    if (u.hostname === "jobs.ashbyhq.com" && parts.length >= 2) return { ats: "ashby", url: `https://jobs.ashbyhq.com/${parts[0]}/${parts[1]}/application` };
    if (/(^|\.)greenhouse\.io$/.test(u.hostname)) {
      // The embed form never redirects to the company's own careers site.
      const embedFor = u.searchParams.get("for");
      const token = u.searchParams.get("token");
      if (embedFor && token) return { ats: "greenhouse", url: greenhouseEmbed(embedFor, token) };
      const i = parts.indexOf("jobs");
      if (i >= 1 && parts[i + 1]) return { ats: "greenhouse", url: greenhouseEmbed(parts[i - 1], parts[i + 1]) };
    }
  }
  // Company-hosted page with ?gh_jid=: the source stored "slug:id" as externalId.
  if (job.ats === "greenhouse" && job.externalId?.includes(":")) {
    const [slug, id] = job.externalId.split(":");
    if (slug && /^\d+$/.test(id ?? "")) return { ats: "greenhouse", url: greenhouseEmbed(slug, id) };
  }
  return null;
}

const greenhouseEmbed = (slug: string, id: string) => `https://job-boards.greenhouse.io/embed/job_app?for=${encodeURIComponent(slug)}&token=${encodeURIComponent(id)}`;

export const CONFIRMATION =
  /thank(s| you) for (applying|your (application|interest|submission))|application (has been |was )?(successfully )?(received|submitted)|we('|’)ve received your application|successfully (applied|submitted)|application submitted/i;

const CONSENT = /\b(agree|consent|acknowledge|confirm|certify|accept|understand|privacy|terms)\b/i;
const DECLINE = "Decline to answer";

/** pickOption (aliases, ranges, "Other" included; see match.ts). Kept as a name the browser code reads well with. */
export const snap = (value: string, options: string[], key?: FieldKey | null) => pickOption(value, options, key);
export { strongMatch };

/** A collected form control (one per question; radio/checkbox groups are one field). */
export interface CollectedField {
  idx: number;
  kind: "text" | "textarea" | "select" | "radio" | "checkbox" | "checkboxes" | "file" | "combobox";
  label: string;
  name: string;
  id: string;
  placeholder: string;
  type: string;
  autocomplete: string;
  required: boolean;
  options: string[];
}

export interface Planned {
  field: CollectedField;
  key: FieldKey | null;
  value: string | null;
  source: "profile" | "bank" | "ai" | "cv" | "default";
}

/**
 * Value for each field from profile / facts / defaults only (no I/O). Fields left with value null are the ones the
 * answer bank, then AI, get asked about.
 */
export function planFromProfile(fields: CollectedField[], bundle: Bundle, jobLocation = ""): Planned[] {
  return fields.map((field) => {
    const key = classifyField({ ...field, label: field.label, options: field.options });
    if (field.kind === "file") return { field, key, value: null, source: "cv" };
    if (field.kind === "checkbox") {
      // A lone required checkbox is almost always "I agree / I confirm".
      const v = field.required && CONSENT.test(field.label) ? "yes" : null;
      return { field, key, value: v, source: "default" };
    }
    let value = key ? valueFor(key, bundle, { label: field.label, jobLocation }) : null;
    let source: Planned["source"] = "profile";
    if (!value && key && DEMOGRAPHIC_KEYS.includes(key) && field.options.length) {
      value = DECLINE;
      source = "default";
    }
    // A profile value that matches none of the options means the field was misclassified: leave it to bank/AI.
    // Comboboxes with no pre-read options are typeahead (city, school): keep the raw value to type.
    if (value && field.options.length) {
      const snapped = snap(value, field.options, key);
      if (field.kind !== "combobox") value = snapped;
      // Combobox: a short list is closed (yes/no, countries) so a weak match means misclassified; a long one is
      // typeahead (schools, cities) showing only its first page, so keep the raw value to type.
      else if (snapped && (source === "default" || strongMatch(value, snapped))) value = snapped;
      else if (field.options.length < 50) value = null;
    }
    return { field, key, value: value || null, source };
  });
}

/** Only required questions go to AI, and never self-ID, work authorization, links or referral names (left for the user). */
export const askAi = (p: Planned) => p.field.required && !neverAi(p.field.label, p.key, p.field.type);

// ── Browser ──────────────────────────────────────────────────────────────────

const CAPTCHA_WIDGET =
  '.g-recaptcha:not([data-size="invisible"]), .h-captcha:not([data-size="invisible"]), .cf-turnstile, iframe[src*="recaptcha"][src*="/anchor"]:not([src*="size=invisible"]), iframe[src*="hcaptcha.com"][src*="checkbox"], iframe[src*="challenges.cloudflare.com"]';
const CAPTCHA_CHALLENGE = 'iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"], iframe[src*="hcaptcha.com"][src*="challenge"], iframe[title*="challenge" i]';
const INVISIBLE_CAPTCHA = 'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], script[src*="recaptcha"], script[src*="hcaptcha"]';

export function launchBrowser(): Promise<Browser> {
  return chromium.launch({ headless: env.PLAYWRIGHT_HEADLESS });
}

async function anyVisible(page: Page, selector: string): Promise<boolean> {
  const loc = page.locator(selector);
  const n = await loc.count().catch(() => 0);
  for (let i = 0; i < Math.min(n, 10); i++) if (await loc.nth(i).isVisible().catch(() => false)) return true;
  return false;
}

/**
 * Runs in the page. A string (not a function) so tsx/esbuild's __name helpers never reach the browser.
 * Tags each control with data-jb="<idx>" (options: "<idx>-<k>") and returns CollectedField[].
 */
const COLLECT = `(() => {
  const clean = (s) => (s || "").replace(/[\\u2731*]/g, " ").replace(/\\s+/g, " ").trim();
  const reqMark = (s) => /[\\u2731*]/.test(s || "");
  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const controls = (root) => [...root.querySelectorAll("input,select,textarea")].filter((e) => e.type !== "hidden");
  const direct = (el) => {
    let t = "";
    if (el.id) { const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) t = l.innerText; }
    if (!t && el.getAttribute("aria-labelledby")) t = el.getAttribute("aria-labelledby").split(/\\s+/).map((i) => document.getElementById(i)?.innerText || "").join(" ");
    if (!t && el.getAttribute("aria-label")) t = el.getAttribute("aria-label");
    if (!t) { const l = el.closest("label"); if (l) t = l.innerText; }
    return t || "";
  };
  // Climb to the smallest ancestor that holds only this question's controls and has text of its own.
  const question = (els, optionTexts) => {
    const legend = els[0].closest("fieldset")?.querySelector("legend")?.innerText;
    if (legend) return legend;
    let p = els[0].parentElement;
    for (let d = 0; p && d < 7; d++, p = p.parentElement) {
      if (controls(p).length > els.length + 1) break;
      let t = p.innerText || "";
      for (const o of optionTexts) if (o) t = t.replace(o, " ");
      if (clean(t).length > 1) return t;
    }
    return "";
  };
  const out = [];
  const seenGroups = new Set();
  let idx = 0;
  for (const el of controls(document)) {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || (tag === "input" ? "text" : tag)).toLowerCase();
    if (["submit", "button", "image", "reset", "search"].includes(type)) continue;
    if (/recaptcha|captcha|honeypot/i.test(el.name + " " + el.id)) continue;
    // A required native <select> hidden behind a custom widget (Lever) still has to be set: filled with force.
    const hiddenSelect = tag === "select" && (el.required || el.getAttribute("aria-required") === "true");
    if (type !== "file" && !hiddenSelect && (!visible(el) || el.tabIndex === -1 || el.closest('[aria-hidden="true"]'))) continue;
    if (type === "radio" || type === "checkbox") {
      let group = el.name ? [...document.querySelectorAll('input[name="' + CSS.escape(el.name) + '"]')] : [el];
      let key = el.name || el;
      if (type === "checkbox" && group.length === 1) {
        // Ashby & co give each box of one question its own name: the question's fieldset is the group.
        const box = el.closest("fieldset, [role=group]");
        const boxes = box ? [...box.querySelectorAll('input[type="checkbox"]')] : [];
        if (boxes.length > 1) { group = boxes; key = box; }
      }
      if (seenGroups.has(key)) continue;
      seenGroups.add(key);
      const opts = group.map((g) => clean(direct(g)) || g.value);
      const i = idx++;
      group.forEach((g, k) => g.setAttribute("data-jb", i + "-" + k));
      const single = type === "checkbox" && group.length === 1;
      const own = clean(direct(el));
      const raw = single ? clean(question(group, [direct(el)]) + " " + own) : question(group, opts);
      out.push({ idx: i, kind: type === "radio" ? "radio" : single ? "checkbox" : "checkboxes", label: clean(raw).slice(0, 400),
        name: el.name || "", id: el.id || "", placeholder: "", type, autocomplete: "",
        required: group.some((g) => g.required || g.getAttribute("aria-required") === "true") || reqMark(raw), options: single ? [] : opts });
      continue;
    }
    const i = idx++;
    el.setAttribute("data-jb", String(i));
    const optionTexts = tag === "select" ? [...el.options].map((o) => o.text) : [];
    const raw = direct(el) || question([el], optionTexts) || el.placeholder || "";
    const combo = el.getAttribute("role") === "combobox" || el.getAttribute("aria-autocomplete") === "list" || /select__input/.test(el.className);
    out.push({ idx: i, kind: type === "file" ? "file" : tag === "select" ? "select" : tag === "textarea" ? "textarea" : combo ? "combobox" : "text",
      label: clean(raw).slice(0, 400), name: el.name || "", id: el.id || "", placeholder: el.placeholder || "", type,
      autocomplete: el.getAttribute("autocomplete") || "",
      required: el.required || el.getAttribute("aria-required") === "true" || reqMark(raw),
      options: tag === "select" ? [...el.options].filter((o) => !o.disabled && o.value !== "").map((o) => o.text.trim()) : [] });
  }
  return out;
})()`;

/**
 * Runs in the page after filling: what would stop a submit. Controls the browser itself calls :invalid or the page marks
 * aria-invalid, plus required questions (asterisk, required, aria-required) still empty. Returns their labels.
 */
const VERIFY = `((req) => {
  const clean = (s) => (s || "").replace(/[\\u2731*]/g, " ").replace(/\\s+/g, " ").trim();
  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const labelOf = (el) => clean((el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]')?.innerText) || el.getAttribute("aria-label")
    || el.closest("label")?.innerText || el.closest("fieldset")?.querySelector("legend")?.innerText || el.parentElement?.parentElement?.innerText || el.name || "field").slice(0, 120);
  const out = [];
  for (const el of document.querySelectorAll("input,select,textarea")) {
    if (el.type === "hidden" || el.disabled || /recaptcha|captcha|honeypot/i.test(el.name + " " + el.id)) continue;
    if (!visible(el) && el.type !== "file" && el.tagName !== "SELECT") continue;
    if (el.getAttribute("aria-invalid") === "true" || el.matches(":invalid")) out.push(labelOf(el));
  }
  const single = (el) => clean(el.closest("[class*=control]")?.querySelector("[class*=single-value],[class*=singleValue],[class*=multi-value],[class*=multiValue]")?.textContent);
  for (const r of req) {
    const els = [...document.querySelectorAll('[data-jb="' + r.idx + '"],[data-jb^="' + r.idx + '-"]')];
    if (!els.length) continue;
    const empty = ["radio", "checkbox", "checkboxes"].includes(r.kind) ? !els.some((e) => e.checked)
      : r.kind === "file" ? !els[0].files?.length
      : r.kind === "combobox" ? !String(els[0].value || "").trim() && !single(els[0])
      : !String(els[0].value || "").trim();
    if (empty) out.push(r.label || labelOf(els[0]));
  }
  return [...new Set(out.filter(Boolean))];
})`;

const jb = (page: Page, idx: number, k?: number) => page.locator(`[data-jb="${k === undefined ? idx : `${idx}-${k}`}"]`).first();

/** Options of THIS combobox's open menu (pages also keep unrelated, always-present role=option lists, e.g. phone country pickers). */
function optionLocator(page: Page, inputId: string): Locator {
  return inputId ? page.locator(`[id^="react-select-${inputId.replace(/"/g, "")}-option"]`) : page.locator('.select__menu [role="option"], [role="listbox"]:visible [role="option"]');
}

/** Open a react-select style combobox (optionally typing to filter / trigger async search) and read its options. */
async function comboOptions(page: Page, el: Locator, inputId: string, typed = ""): Promise<string[]> {
  await page.keyboard.press("Escape").catch(() => {});
  await el.click({ timeout: 3_000 }).catch(() => {});
  if (typed) await el.fill(typed).catch(() => {});
  const opts = optionLocator(page, inputId);
  // Async (typeahead) menus fill in after a network round trip.
  await opts.first().waitFor({ timeout: typed ? 4_000 : 1_500 }).catch(() => {});
  const texts = await opts.allInnerTexts().catch(() => []);
  return texts.map((t) => t.trim()).filter(Boolean).slice(0, 200);
}

/** Labels of what would stop a submit right now (VERIFY), for the planned fields that are required. */
export async function pageBlockers(page: Page, plan: Planned[]): Promise<string[]> {
  const required = plan.filter((p) => p.field.required).map((p) => ({ idx: p.field.idx, kind: p.field.kind, label: p.field.label }));
  return ((await page.evaluate(`${VERIFY}(${JSON.stringify(required)})`).catch(() => [])) as string[]) ?? [];
}

export async function collect(page: Page): Promise<CollectedField[]> {
  const fields = (await page.evaluate(COLLECT)) as CollectedField[];
  for (const f of fields.filter((x) => x.kind === "combobox")) {
    f.options = await comboOptions(page, jb(page, f.idx), f.id);
    await page.keyboard.press("Escape").catch(() => {});
  }
  return fields;
}

/** Fill one field. Returns the value that landed, or null. */
export async function fillOne(page: Page, p: Planned, cvPath: string | null, cvName: string, coverPath: string | null = null): Promise<string | null> {
  const { field: f, value } = p;
  const el = jb(page, f.idx);
  try {
    switch (f.kind) {
      case "file":
        if (p.key === "coverLetter" && coverPath && value) {
          await el.setInputFiles(coverPath, { timeout: 5_000 });
          return value;
        }
        if (p.key !== "resume" || !cvPath) return null;
        await el.setInputFiles(cvPath, { timeout: 5_000 });
        await page.waitForTimeout(1_500);
        return cvName;
      case "text":
      case "textarea":
        if (!value) return null;
        await el.fill(value, { timeout: 5_000 });
        // Location typeaheads (Lever) only count a suggestion that was picked, not typed text.
        if (p.key === "location" || p.key === "city") await pickSuggestion(page, value);
        return value;
      case "select": {
        const opt = value && snap(value, f.options, p.key);
        if (!opt) return null;
        await el.selectOption({ label: opt }, { timeout: 5_000, force: true });
        return opt;
      }
      case "radio": {
        const opt = value && snap(value, f.options, p.key);
        if (!opt) return null;
        await check(jb(page, f.idx, f.options.indexOf(opt)));
        return opt;
      }
      case "checkboxes": {
        const picked = (value ?? "").split(/[,;|\n]/).map((v) => snap(v.trim(), f.options, p.key)).filter((x): x is string => !!x);
        for (const opt of new Set(picked)) await check(jb(page, f.idx, f.options.indexOf(opt)));
        return picked.length ? [...new Set(picked)].join(", ") : null;
      }
      case "checkbox":
        if (!value || !/^(y|yes|true|1|agree|i agree|confirmed?)\b/i.test(value)) return null;
        await check(jb(page, f.idx, 0));
        return "yes";
      case "combobox": {
        if (!value) return null;
        // Typeahead menus show the stale unfiltered list first; poll until a real match arrives.
        const pickStrong = (opts: string[]) => {
          const o = snap(value, opts, p.key);
          return o && strongMatch(value, o) ? o : null;
        };
        let opt = pickStrong(await comboOptions(page, el, f.id, value.slice(0, 40)));
        for (let i = 0; !opt && i < 8; i++) {
          await page.waitForTimeout(500);
          opt = pickStrong(await optionLocator(page, f.id).allInnerTexts().catch(() => []));
        }
        if (!opt && f.options.length) {
          // Typed filter found nothing: try the full list, but only a strong match (a loose word overlap would pick
          // e.g. the first "... University" in a school list).
          await el.fill("").catch(() => {});
          const full = snap(value, await comboOptions(page, el, f.id), p.key);
          opt = full && strongMatch(value, full) ? full : null;
        }
        if (!opt) {
          await page.keyboard.press("Escape").catch(() => {});
          return null;
        }
        const exact = new RegExp(`^\\s*${opt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`);
        await optionLocator(page, f.id).filter({ hasText: exact }).first().click({ timeout: 3_000 });
        return opt;
      }
    }
  } catch {
    return null;
  }
}

/** Click the suggestion an autocomplete shows for a typed place, if one names the same place. */
async function pickSuggestion(page: Page, value: string) {
  const opts = page.locator('.dropdown-location, .pac-item, [role="listbox"]:visible [role="option"]');
  await opts.first().waitFor({ timeout: 3_000 }).catch(() => {});
  const texts = await opts.allInnerTexts().catch(() => [] as string[]);
  const city = value.split(",")[0].trim();
  const i = texts.findIndex((t) => strongMatch(value, t) || t.toLowerCase().startsWith(city.toLowerCase()));
  if (i >= 0) await opts.nth(i).click({ timeout: 3_000 }).catch(() => {});
}

async function check(el: Locator) {
  if (!(await el.check({ timeout: 3_000, force: true }).then(() => true, () => false))) await el.dispatchEvent("click");
}

async function screenshot(page: Page, userId: number, jobId: number): Promise<string> {
  await mkdir(join(process.cwd(), "screenshots"), { recursive: true });
  const rel = `screenshots/apply-${userId}-${jobId}-${Date.now()}.png`;
  await page.screenshot({ path: join(process.cwd(), rel), fullPage: true, timeout: 20_000 }).catch(() => page.screenshot({ path: join(process.cwd(), rel) }));
  return rel;
}

// ── Public API ───────────────────────────────────────────────────────────────

export async function autoApply(userId: number, jobId: number, opts: { dryRun?: boolean; browser?: Browser } = {}): Promise<AutoResult> {
  const dryRun = opts.dryRun ?? env.DRY_RUN;
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
  if (!job) throw new Error(`Job ${jobId} not found`);
  // Never a second application to the same job (scheduler, job page and extension all end up here or in recordApplication).
  const prior = await lastSubmitted(userId, jobId);
  if (prior) return { applicationId: prior.id, status: "skipped", message: `Already applied on ${prior.createdAt.toISOString().slice(0, 10)}` };

  const record = async (status: AutoStatus, message: string, extra: { url?: string; cvId?: number | null; fields?: { label: string; value: string; source: string }[]; screenshot?: string | null } = {}) => {
    const [row] = await db
      .insert(schema.applications)
      .values({
        userId,
        jobId,
        cvId: extra.cvId ?? null,
        method: "auto",
        status,
        url: extra.url ?? job.applyUrl ?? job.url,
        fields: extra.fields ?? [],
        screenshot: extra.screenshot ?? null,
        error: status === "submitted" || status === "filled" ? null : message.slice(0, 2000),
        dryRun,
      })
      .returning({ id: schema.applications.id });
    if (status === "submitted") {
      await linkUserJobs(userId, null, [jobId]);
      await db
        .update(schema.userJobs)
        .set({ status: "applied", appliedAt: new Date(), updatedAt: new Date(), ...(extra.cvId ? { cvId: extra.cvId } : {}) })
        .where(and(eq(schema.userJobs.userId, userId), eq(schema.userJobs.jobId, jobId)));
    }
    return { applicationId: row.id, status, message };
  };

  const target = resolveTarget(job);
  if (!target) return record("skipped", `${job.ats ?? "This ATS"} isn't supported for auto-apply: use the extension`);

  const bundle = await getBundle(userId);
  if (!bundle.profile.fullName || !bundle.profile.email) return record("skipped", "Fill in your name and email on the Profile page first", { url: target.url });
  const picked = await pickCv(userId, { title: job.title, description: job.description });
  const cv = picked ? await getCvFile(userId, picked.cvId) : null;

  const browser = opts.browser ?? (await launchBrowser());
  const tmp = join(tmpdir(), `jobingo-${userId}-${Date.now()}`);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  try {
    let cvPath: string | null = null;
    await mkdir(tmp, { recursive: true });
    if (cv) {
      cvPath = join(tmp, cv.filename.replace(/[\\/:*?"<>|]+/g, "_") || "resume.pdf");
      await writeFile(cvPath, cv.content);
    }
    const page = await ctx.newPage();
    await page.goto(target.url, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.waitForSelector("input:not([type=hidden]), textarea", { timeout: 25_000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});

    if (await anyVisible(page, CAPTCHA_WIDGET)) {
      return record("skipped", "captcha — finish via extension", { url: target.url, cvId: picked?.cvId, screenshot: await screenshot(page, userId, jobId) });
    }

    const fields = await collect(page);
    if (!fields.some((f) => f.kind !== "file")) {
      return record("failed", "No application form found on the page", { url: target.url, screenshot: await screenshot(page, userId, jobId) });
    }
    // "Autofill from resume" uploads (Ashby) re-parse the CV and re-render the form; use the real resume input.
    const usable = fields.filter((f) => !(f.kind === "file" && /autofill/i.test(f.label)));

    const plan = planFromProfile(usable, bundle, job.location ?? "");
    // Cover letters are written per job below, never reused from another job's saved answer.
    const unknown = plan.filter((p) => !p.value && p.field.kind !== "file" && p.field.label && p.key !== "coverLetter");
    // Answer bank for every unknown; AI only for required ones still empty (one batch).
    const bank = await lookupAnswers(userId, unknown.map((p) => p.field.label));
    for (const p of unknown) {
      const saved = bank.get(p.field.label);
      const v = saved && (p.field.options.length ? snap(saved, p.field.options, p.key) : saved);
      if (v) Object.assign(p, { value: v, source: "bank" });
    }
    // Self-ID, work authorization and links are never guessed: left empty, they make the attempt "needs you".
    // A cover letter field (text or upload) gets one tailored letter for this job, not an answer per field.
    const letterFields = plan.filter((p) => p.key === "coverLetter" && !p.value);
    const letter = letterFields.length ? await coverLetter(userId, { title: job.title, company: job.company, description: job.description }) : null;
    let coverPath: string | null = null;
    if (letter) {
      coverPath = join(tmp, `Cover letter - ${job.company.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 60)}.txt`);
      await writeFile(coverPath, letter);
      for (const p of letterFields) Object.assign(p, { value: letter, source: "ai" });
    }
    const forAi = unknown.filter((p) => !p.value && askAi(p));
    if (forAi.length) {
      const got = await answerQuestions(userId, {
        questions: forAi.map((p) => ({ question: p.field.label, type: p.field.kind, options: p.field.options.length ? p.field.options : undefined })),
        job: { title: job.title, company: job.company, description: job.description.slice(0, 3000) },
      });
      for (const p of forAi) if (got[p.field.label]) Object.assign(p, { value: got[p.field.label], source: "ai" });
    }

    const filled: { label: string; value: string; source: string }[] = [];
    const missing: string[] = [];
    // Files last: an upload can re-render the form and drop the data-jb tags on everything after it.
    for (const p of [...plan.filter((x) => x.field.kind !== "file"), ...plan.filter((x) => x.field.kind === "file")]) {
      const landed = await fillOne(page, p, cvPath, cv?.filename ?? "", coverPath);
      if (landed) filled.push({ label: p.field.label || p.field.name || p.key || "field", value: landed.slice(0, 5000), source: p.source });
      else if (p.field.required) missing.push(`${p.field.label || p.field.name || "unlabeled field"}${p.value ? ` (couldn't set "${p.value.slice(0, 40)}")` : ""}`);
    }
    // What the page itself says is still wrong, so a form with a missed required question is never reported "filled".
    const blockers = (await pageBlockers(page, plan)).filter((l) => !missing.some((m) => m.startsWith(l)));
    const shot = await screenshot(page, userId, jobId);
    const base = { url: target.url, cvId: picked?.cvId ?? null, fields: filled, screenshot: shot };
    const invisible = (await page.locator(INVISIBLE_CAPTCHA).count().catch(() => 0)) > 0;

    const needs = [...missing, ...blockers];
    if (needs.length) return record("skipped", `Needs you: ${needs.length} required field${needs.length === 1 ? "" : "s"} left empty: ${needs.slice(0, 8).join("; ")}`, base);
    if (dryRun) return record("filled", `Dry run: filled ${filled.length} fields, not submitted${invisible ? " (page has an invisible captcha; a live submit may need the extension)" : ""}`, base);

    const submit = page.locator('button[type="submit"], input[type="submit"], button:has-text("Submit application"), button:has-text("Submit")').last();
    if (!(await submit.count())) return record("failed", "Submit button not found", base);
    await submit.click({ timeout: 10_000 });
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(1_000);
      if (await anyVisible(page, CAPTCHA_CHALLENGE)) return record("skipped", "captcha — finish via extension", { ...base, screenshot: await screenshot(page, userId, jobId) });
      const text = await page.locator("body").innerText({ timeout: 2_000 }).catch(() => "");
      if (CONFIRMATION.test(text) || /\/(thanks|confirmation|success)\b/.test(page.url())) {
        return record("submitted", "Application submitted", { ...base, screenshot: await screenshot(page, userId, jobId) });
      }
    }
    return record("failed", "No confirmation after submit (check the screenshot for validation errors)", { ...base, screenshot: await screenshot(page, userId, jobId) });
  } catch (err) {
    return record("failed", err instanceof Error ? err.message : String(err), { url: target.url, cvId: picked?.cvId ?? null });
  } finally {
    await ctx.close().catch(() => {});
    if (!opts.browser) await browser.close().catch(() => {});
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

// ── Scheduled job ────────────────────────────────────────────────────────────

/** Jobs this user could auto-apply to now, best first. */
export async function autoApplyCandidates(userId: number, minScore: number, limit: number) {
  const rows = await db
    .select({ jobId: schema.userJobs.jobId })
    .from(schema.userJobs)
    .innerJoin(schema.jobs, eq(schema.jobs.id, schema.userJobs.jobId))
    .where(
      and(
        eq(schema.userJobs.userId, userId),
        inArray(schema.userJobs.status, ["new", "saved"]),
        inArray(schema.jobs.ats, [...SUPPORTED_ATS]),
        eq(schema.jobs.closed, false),
        sql`greatest(coalesce(${schema.userJobs.aiScore}, 0), ${schema.userJobs.score}) >= ${minScore}`,
        notAttempted(userId, schema.userJobs.jobId),
      ),
    )
    .orderBy(sql`greatest(coalesce(${schema.userJobs.aiScore}, 0), ${schema.userJobs.score}) desc`)
    .limit(limit);
  return rows.map((r) => r.jobId);
}

export async function autoAttemptsToday(userId: number): Promise<number> {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.applications)
    .where(and(eq(schema.applications.userId, userId), eq(schema.applications.method, "auto"), inArray(schema.applications.status, ["submitted", "filled"]), gte(schema.applications.createdAt, start)));
  return r?.n ?? 0;
}

let manualRuns = 0;

/** The job page's "Auto-apply" button: same daily cap as the scheduler, and at most APPLY_CONCURRENCY browsers at once. */
export async function autoApplyNow(userId: number, jobId: number): Promise<AutoResult | { error: string }> {
  const { dailyCap } = await getSetting(userId, "apply");
  if ((await autoAttemptsToday(userId)) >= dailyCap) return { error: `Daily auto-apply cap of ${dailyCap} reached (Settings)` };
  if (manualRuns >= env.APPLY_CONCURRENCY) return { error: "Auto-apply is busy with other applications. Try again in a minute." };
  manualRuns++;
  try {
    return await autoApply(userId, jobId);
  } finally {
    manualRuns--;
  }
}

const firstLine = (err: unknown) => (err instanceof Error ? err.message : String(err)).split(/\r?\n/)[0].slice(0, 200);

export const autoApplyJob: JobDef = {
  id: "auto-apply",
  title: "Auto-apply to top matches (Greenhouse, Lever, Ashby)",
  schedule: "*/15 * * * *",
  async run({ limit, userId }) {
    const users = await db
      .select({ userId: schema.settings.userId })
      .from(schema.settings)
      .where(and(eq(schema.settings.key, "apply"), sql`(${schema.settings.value}->>'autoApplyEnabled')::boolean is true`, userId ? eq(schema.settings.userId, userId) : undefined));
    const out = { processed: 0, succeeded: 0, failed: 0, skipped: 0, message: "" };
    if (!users.length) return { ...out, message: "No user has auto-apply enabled" };
    // One shared browser, APPLY_CONCURRENCY users at a time, each in its own context; a user's jobs stay sequential.
    let browser: Promise<Browser> | null = null;
    const notes = new Set<string>();
    try {
      await eachLimit(
        users,
        async ({ userId: uid }) => {
          const s = await getSetting(uid, "apply");
          const room = Math.max(0, s.dailyCap - (await autoAttemptsToday(uid)));
          const ids = await autoApplyCandidates(uid, s.minScore, Math.min(room, limit ?? room));
          for (const jobId of ids) {
            // A browser that won't launch fails this run's attempts with one clear note, not the whole job mid-flight.
            const b = await (browser ??= launchBrowser()).catch((err: unknown) => {
              notes.add(`browser failed to launch: ${firstLine(err)}`);
              return null;
            });
            if (!b) return;
            out.processed++;
            try {
              const r = await autoApply(uid, jobId, { browser: b });
              if (r.status === "failed") out.failed++;
              else if (r.status === "skipped") out.skipped++;
              else out.succeeded++;
            } catch (err) {
              out.failed++;
              notes.add(`job ${jobId}: ${firstLine(err)}`);
            }
          }
        },
        env.APPLY_CONCURRENCY,
      );
    } finally {
      const launched = browser as Promise<Browser> | null; // assigned inside the callbacks; TS can't see that
      if (launched) await (await launched.catch(() => null))?.close().catch(() => {});
    }
    const failedLaunch = [...notes].some((n) => n.startsWith("browser"));
    return { ...out, failed: out.failed + (failedLaunch ? 1 : 0), message: `${out.processed} attempted across ${users.length} user(s): ${out.succeeded} filled/submitted, ${out.skipped} skipped (need you), ${out.failed} failed${notes.size ? `; ${[...notes].slice(0, 5).join("; ")}` : ""}` };
  },
};
