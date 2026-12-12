import type { RawJob } from "./types";
import type { jobs } from "@/db/schema";

export type NewJob = typeof jobs.$inferInsert;

const COMPANY_SUFFIX = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|gmbh|plc|pvt|private|sa|ag|bv|srl)\b/g;

const clean = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function normalizeCompany(company: string): string {
  return clean(company).replace(COMPANY_SUFFIX, " ").replace(/\s+/g, " ").trim();
}

/** Only the city / first segment counts: "Berlin, Germany" = "Berlin", "Remote - US" = "Remote (United States)". */
function normalizeLocation(loc: string): string {
  return clean((loc || "").split(/[,;|/(]| - | or /i)[0]);
}

/** Dedupe key across sources. Seniority words stay in the title on purpose: "Senior X" ≠ "X". */
export function fingerprint(company: string, title: string, location: string): string {
  const t = clean(title).replace(/\b(m f d|f m d|m w d|h f)\b/g, "").replace(/\s+/g, " ").trim();
  return `${normalizeCompany(company)}|${t}|${normalizeLocation(location)}`;
}

/** "company|title" part of a fingerprint (a private "#u" suffix dropped). */
export const jobKey = (fp: string) => fp.split("#u")[0].split("|").slice(0, 2).join("|");
const place = (fp: string) => fp.split("#u")[0].split("|")[2] ?? "";

const VAGUE = new Set(["", "remote", "anywhere", "worldwide", "global", "hybrid", "onsite", "on site", "multiple locations", "various", "pakistan", "pk", "us", "usa", "us only", "united states", "uk", "united kingdom", "uae", "united arab emirates", "saudi arabia", "ksa", "qatar", "oman", "kuwait", "bahrain", "canada", "india", "germany", "europe", "emea"]);
const vague = (p: string) => VAGUE.has(p) || p.startsWith("remote ");

/**
 * Two listings of the same company + title are one job when their places can't contradict: one is vague
 * ("Pakistan", "Remote", empty) or one extends the other ("lahore" / "lahore ferozepur road"). "Gilgit" ≠ "Hunza".
 */
export function samePlace(fpA: string, fpB: string): boolean {
  const a = place(fpA);
  const b = place(fpB);
  return a === b || vague(a) || vague(b) || a.startsWith(`${b} `) || b.startsWith(`${a} `);
}

const cap = (s: string | null | undefined, n: number) => (s ? s.trim().slice(0, n) : s ?? null);

const VALID_TYPES = new Set(["internship", "fulltime", "parttime", "contract", "unknown"]);

export function guessJobType(title: string, description = ""): string {
  const t = `${title} ${description.slice(0, 600)}`.toLowerCase();
  if (/\b(intern|internship|co-?op|werkstudent|praktikum|trainee)\b/.test(title.toLowerCase())) return "internship";
  if (/\bcontract(or)?\b|\bfreelance\b/.test(t)) return "contract";
  if (/\bpart[- ]time\b/.test(t)) return "parttime";
  if (/\bfull[- ]time\b/.test(t)) return "fulltime";
  // Whole text: boards put the employment terms and benefits at the end (40% of jobs had no type before this).
  const d = description.slice(0, 20_000);
  if (/\b(contract (role|position|basis|assignment)|fixed[- ]term|\d+[- ]months? contract)\b/i.test(d)) return "contract";
  if (/\b(full[- ]?time|permanent (role|position|job|contract|employment|opportunity))\b/i.test(d)) return "fulltime";
  // Salaried benefits come with permanent jobs.
  if (/\b(401\(?k\)?|provident fund|gratuity|(health|medical) insurance|paid time off|annual (base )?salary|base salary|per annum)\b/i.test(d)) return "fulltime";
  return "unknown";
}

export function normalizeRawJob(raw: RawJob): NewJob {
  const title = (raw.title ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const company = (raw.company ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const location = (raw.location ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const description = (raw.description ?? "").trim().slice(0, 20_000);
  const remote = raw.remote ?? /\bremote\b/i.test(location);
  const jobType = raw.jobType && VALID_TYPES.has(raw.jobType) && raw.jobType !== "unknown" ? raw.jobType : guessJobType(title, description);
  const postedAt = raw.postedAt instanceof Date && !Number.isNaN(raw.postedAt.getTime()) && raw.postedAt.getTime() <= Date.now() + 86_400_000 ? raw.postedAt : null;
  return {
    source: raw.source,
    externalId: cap(raw.externalId, 200),
    fingerprint: fingerprint(company, title, location),
    url: raw.url.trim().slice(0, 2000),
    applyUrl: cap(raw.applyUrl, 2000),
    title,
    company,
    companyDomain: cap(raw.companyDomain?.toLowerCase().replace(/^www\./, ""), 200),
    location,
    remote,
    jobType,
    description,
    salary: cap(raw.salary, 200),
    ats: cap(raw.ats, 40),
    postedAt,
  };
}
