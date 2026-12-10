import * as cheerio from "cheerio";
import { sub } from "./tab-boards";
import type { SourceQuery } from "./types";

// Browser-safe module (bundled into the extension): no Node, env or DB imports here.

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

/** HTML → plain text, keeping paragraph / list breaks. Entities are decoded by cheerio. */
export function stripHtml(html: string | null | undefined): string {
  if (!html) return "";
  // Some APIs (greenhouse) return entity-escaped HTML: decode once so the tags become real tags.
  const src = /&lt;\/?[a-z]/i.test(html) && !/<[a-z]/i.test(html) ? cheerio.load(`<div>${html}</div>`)("div").text() : html;
  const $ = cheerio.load(src);
  $("script,style,noscript").remove();
  $("br").replaceWith("\n");
  $("li").each((_, el) => {
    $(el).prepend("• ");
  });
  $("p,div,li,h1,h2,h3,h4,h5,h6,tr,section,article,ul,ol").each((_, el) => {
    $(el).append("\n");
  });
  return $.root()
    .text()
    .replace(/ /g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Lowercase words; keeps "node.js", "c++", "c#" but drops sentence dots. */
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, " ")
    .replace(/\.(?![a-z0-9])|(?<![a-z0-9])\./g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function detectJobType(title: string, text = ""): string {
  const t = norm(title);
  if (/\b(intern|internship|co op|coop|apprentice|placement|summer analyst|werkstudent)\b/.test(t)) return "internship";
  if (/\b(contract|contractor|freelance|temporary|temp)\b/.test(t)) return "contract";
  if (/\b(part time|parttime)\b/.test(t)) return "parttime";
  if (/\b(new grad|graduate|entry level|junior|full time|fulltime)\b/.test(t)) return "fulltime";
  const d = norm(text.slice(0, 3000));
  if (/\binternship\b/.test(d) && /\bintern\b/.test(t)) return "internship";
  if (/\b(part time)\b/.test(d)) return "parttime";
  if (/\b(full time|fulltime)\b/.test(d)) return "fulltime";
  return "unknown";
}

export function detectRemote(location: string | null | undefined, text = ""): boolean {
  if (/\b(remote|anywhere|work from home|wfh|distributed)\b/i.test(location ?? "")) return true;
  return /\b(fully remote|100% remote|remote[- ]first|remote position|this role is remote)\b/i.test(text.slice(0, 4000));
}

export function guessAts(url: string): string | null {
  const h = domainOf(url) ?? "";
  if (/greenhouse\.io$/.test(h)) return "greenhouse";
  if (/lever\.co$/.test(h)) return "lever";
  if (/ashbyhq\.com$/.test(h)) return "ashby";
  if (/myworkdayjobs\.com$|workday\.com$/.test(h)) return "workday";
  if (/smartrecruiters\.com$/.test(h)) return "smartrecruiters";
  if (/workable\.com$/.test(h)) return "workable";
  if (/indeed\./.test(h)) return "indeed";
  if (/linkedin\.com$/.test(h)) return "linkedin";
  return null;
}

/** Bare hostname without www., or null for non-URLs. */
export function domainOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
/** Server-only second try for a fetch the host blocked or dropped (fetch-proxy.ts routes it through another IP). */
let retryBlocked: Fetch | null = null;
export const setBlockedRetry = (f: Fetch | null) => void (retryBlocked = f);

async function get(url: string, init: RequestInit = {}): Promise<Response> {
  const opts = (): RequestInit => ({
    ...init,
    headers: { "User-Agent": BROWSER_UA, ...(init.headers as Record<string, string>) },
    signal: init.signal ?? AbortSignal.timeout(20_000),
  });
  let res = await fetch(url, opts()).catch((err) => {
    if (!retryBlocked) throw err;
    return retryBlocked(url, opts());
  });
  if (retryBlocked && [403, 406, 429].includes(res.status)) res = await retryBlocked(url, opts()).catch(() => res);
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status} for ${url}`);
  return res;
}

export async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  return (await (await get(url, { ...init, headers: { Accept: "application/json", ...(init.headers as Record<string, string>) } })).json()) as T;
}

export async function fetchText(url: string, init: RequestInit = {}): Promise<string> {
  return (await get(url, init)).text();
}

/** Run at most `n` tasks at once: `const limit = pLimit(4); await Promise.all(xs.map((x) => limit(() => f(x))))`. */
export function pLimit(n: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= n) await new Promise<void>((r) => queue.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}

type Matchable = { title: string; description?: string; location?: string | null; remote?: boolean; jobType?: string; postedAt?: Date | null };

/**
 * Keywords "react, frontend developer" = comma-separated OR-groups. A group matches when all its words appear in the
 * title, or (for multi-word groups) the exact phrase appears in the description.
 */
export function matchesQuery(job: Matchable, q: Pick<SourceQuery, "keywords" | "location" | "remoteOnly" | "jobType" | "maxAgeDays">, now = Date.now()): boolean {
  const groups = q.keywords
    .split(",")
    .map((g) => norm(g))
    .filter(Boolean);
  if (groups.length) {
    const title = ` ${norm(job.title)} `;
    const desc = ` ${norm(job.description ?? "")} `;
    const hit = groups.some((g) => {
      const words = g.split(" ");
      if (words.every((w) => wordIn(title, w))) return true;
      return words.length > 1 && desc.includes(` ${g} `) && words.some((w) => wordIn(title, w));
    });
    if (!hit) return false;
  }
  const remote = job.remote ?? detectRemote(job.location, job.description);
  if (q.remoteOnly && !remote) return false;
  const loc = norm(q.location ?? "");
  if (loc && !/^(remote|anywhere|worldwide)$/.test(loc)) {
    const jl = norm(job.location ?? "");
    // Remote jobs pass a location filter; otherwise any location token (city/state/country) must appear.
    // "Lahore" satisfies "Pakistan": many boards list the city only.
    const country = /^(pakistan|uae|united arab emirates|saudi arabia|india|uk|united kingdom|canada|australia|germany|usa|united states)$/.test(loc) ? sub(loc) : undefined;
    if (!remote && !loc.split(" ").some((t) => t.length > 1 && wordIn(` ${jl} `, t)) && !(country && sub(job.location ?? "") === country)) return false;
  } else if (loc && !remote) return false;
  if (q.jobType && q.jobType !== "any") {
    const t = job.jobType && job.jobType !== "unknown" ? job.jobType : detectJobType(job.title, job.description);
    if (t !== q.jobType && !(t === "unknown" && q.jobType === "fulltime")) return false;
  }
  if (q.maxAgeDays > 0 && job.postedAt && now - job.postedAt.getTime() > q.maxAgeDays * 86_400_000) return false;
  return true;
}

const SUFFIXES = ["s", "ing", "ship", "ships"];

/**
 * Whole word with light stemming: engineer ↔ engineers ↔ engineering, intern ↔ interns ↔ internship,
 * but not intern ↔ internal.
 */
const stem = (w: string) => SUFFIXES.reduce((b, s) => (b.length > s.length + 2 && b.endsWith(s) ? b.slice(0, -s.length) : b), w);

export function wordIn(padded: string, w: string): boolean {
  const base = stem(w);
  return [base, ...SUFFIXES.map((s) => base + s)].some((v) => padded.includes(` ${v} `));
}

/**
 * Word stems of all keyword groups. A job matchesQuery() only if its title contains at least one of them, so
 * "title contains any stem" is a safe pre-filter (SQL ILIKE) before running matchesQuery on the rows.
 */
export const keywordStems = (keywords: string) => [...new Set(keywords.split(",").flatMap((g) => norm(g).split(" ")).filter(Boolean).map(stem))];

/** One spelling per query: "Node , React Dev" and "react dev, node" → "node,react dev". Cache keys use it. */
export const normalKeywords = (keywords: string) => [...new Set(keywords.split(",").map(norm).filter(Boolean))].sort().join(",");

/** Title-case a slug: "open-ai_labs" → "Open Ai Labs". */
export function slugToName(slug: string): string {
  return slug
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export { cached } from "@/lib/cache";

/** Boards that 404'd; skipped for the life of the process. shortcut: in-memory, add a companies.dead column if restarts matter. */
export const deadBoards = new Set<string>();
