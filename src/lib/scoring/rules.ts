/**
 * Free, rule-based job fit (0-100). Runs on every new job; only the top few ever reach the AI rerank.
 * Weights: title vs search keywords 40, skills 30, location/remote 10, job type 10, recency 10; seniority mismatch -35,
 * asks for more years than the user has -25.
 */

export interface ScoreJob {
  title: string;
  description: string;
  location: string;
  remote: boolean;
  jobType: string;
  postedAt: Date | null;
}

export interface ScoreContext {
  profileSkills: string[];
  cvKeywords: string[];
  search: { keywords: string; location: string; remoteOnly: boolean; jobType: string; excludeKeywords: string; experience?: string };
  /** Extra title terms (e.g. from CV target roles). */
  titleTerms?: string[];
  /** Profile years of experience (facts.yearsExperience); null/undefined = unknown. */
  userYears?: number | null;
}

const GENERIC = new Set(["job", "jobs", "role", "position", "remote", "and", "or", "the", "a", "in", "for", "of", "with"]);
const SENIOR = /\b(senior|sr\.?|staff|principal|lead|head|director|manager|vp|chief|architect)\b/i;
const JUNIOR_WANTED = /\b(intern|internship|junior|jr|entry|graduate|grad|new grad|trainee|student)\b/i;

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map((w) => w.replace(/\.$/, ""))
    .filter((w) => w.length > 1 && !GENERIC.has(w));

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whole-term match that works for c++, c#, node.js. */
const has = (hay: string, term: string) => new RegExp(`(^|[^a-z0-9])${escape(term.toLowerCase())}($|[^a-z0-9])`, "i").test(hay);

export function ruleScore(job: ScoreJob, ctx: ScoreContext): { score: number; reasons: string[] } {
  const title = job.title.toLowerCase();
  const text = `${job.title}\n${job.description}`.toLowerCase();
  const reasons: string[] = [];

  // Title only: "we mentor junior and senior engineers" in a description must not exclude a junior role.
  const excluded = ctx.search.excludeKeywords
    .split(/[,\n]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .find((x) => has(title, x));
  if (excluded) return { score: 0, reasons: [`excluded: "${excluded}"`] };

  // Title vs search keywords (40). Comma = alternatives ("react, frontend"); words inside one alternative all count.
  const phrases = ctx.search.keywords.split(/[,\n]|\bor\b/i).map((p) => p.trim()).filter(Boolean);
  let titlePts = 0;
  for (const p of phrases) {
    const ws = words(p);
    if (!ws.length) continue;
    const hit = ws.filter((w) => has(title, w)).length / ws.length;
    titlePts = Math.max(titlePts, hit * 40);
  }
  const extra = (ctx.titleTerms ?? []).some((t) => t && has(title, t));
  if (titlePts < 40 && extra) titlePts = Math.max(titlePts, 25);
  if (!phrases.length && !extra) titlePts = 20;
  if (titlePts >= 30) reasons.push("title matches");
  else if (titlePts > 0) reasons.push("title partly matches");

  // Skills (30): share of the user's skills found, saturating at 6 matches.
  const skills = [...new Set([...ctx.profileSkills, ...ctx.cvKeywords].map((s) => s.trim().toLowerCase()).filter((s) => s.length > 1))];
  const matched = skills.filter((s) => has(text, s));
  const skillPts = skills.length ? Math.min(30, (matched.length / Math.min(6, skills.length)) * 30) : 15;
  if (matched.length) reasons.push(`skills: ${matched.slice(0, 6).join(", ")}`);

  // Location / remote (10)
  let locPts = 5;
  const wantLoc = ctx.search.location.trim().toLowerCase();
  if (ctx.search.remoteOnly) {
    locPts = job.remote ? 10 : 0;
    if (!job.remote) reasons.push("not remote");
  } else if (wantLoc) {
    const firstPart = wantLoc.split(",")[0].trim();
    if (firstPart && job.location.toLowerCase().includes(firstPart)) locPts = 10;
    else if (job.remote) locPts = 8;
    else locPts = 2;
  }
  if (locPts >= 8) reasons.push(job.remote ? "remote" : "location fits");

  // Job type (10)
  let typePts = 6;
  const want = ctx.search.jobType;
  if (want && want !== "any") {
    if (job.jobType === want) typePts = 10;
    else if (job.jobType === "unknown") typePts = 5;
    else typePts = 0;
  }
  if (want === "internship" && job.jobType !== "internship" && !/\bintern/i.test(title)) typePts = 0;

  // Recency (10)
  let recPts = 5;
  if (job.postedAt) {
    const days = (Date.now() - job.postedAt.getTime()) / 86_400_000;
    recPts = days <= 3 ? 10 : days <= 7 ? 8 : days <= 14 ? 6 : days <= 30 ? 3 : 0;
    if (days <= 3) reasons.push("posted recently");
  }

  let score = titlePts + skillPts + locPts + typePts + recPts;

  // The user's level applies even when the search's experience is "any".
  const xp = ctx.search.experience ?? "any";
  const years = Number.isFinite(ctx.userYears) ? (ctx.userYears as number) : (LEVEL_YEARS[xp] ?? null);
  const wantsJunior = want === "internship" || JUNIOR_WANTED.test(ctx.search.keywords) || xp === "none" || xp === "junior" || (years !== null && years < 3);
  if (wantsJunior && SENIOR.test(job.title) && !JUNIOR_WANTED.test(job.title)) {
    score -= 35;
    reasons.push("too senior");
  }
  const needed = years !== null ? yearsRequired(job.description) : null;
  if (needed !== null && years !== null && needed > years + 1) {
    score -= 25;
    reasons.push(`asks for ${needed}+ years`);
  }
  if (want === "internship" && !/\bintern|co-?op|trainee|student/i.test(title) && job.jobType !== "internship") {
    score -= 15;
    reasons.push("not an internship");
  }

  return { score: Math.max(0, Math.min(100, Math.round(score))), reasons };
}

// ── hard fit: jobs a search never shows (experience level, city vs remote) ──

export const EXPERIENCE = { any: "Any level", none: "No experience (fresher / intern)", junior: "Junior (1-2 years)", mid: "Mid (3-5 years)", senior: "Senior (6+ years)" } as const;
export type Experience = keyof typeof EXPERIENCE;
/** Typical years for a level, when the profile has no number. */
const LEVEL_YEARS: Record<string, number> = { none: 0, junior: 2, mid: 5 };

/** Years of experience from the profile fact ("3", "3 years", "2.5") to a level. */
export function experienceFromYears(years: string | undefined): Experience {
  const n = parseFloat(years ?? "");
  if (!Number.isFinite(n)) return "any";
  return n < 1 ? "none" : n < 3 ? "junior" : n < 6 ? "mid" : "senior";
}

const YEARS = /(?:at least|minimum(?: of)?|min\.?)?\s*(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:-|–|to)\s*\d{1,2}\s*)?\+?\s*(?:years?|yrs?)(?:'|’)?\s*(?:of\s+)?(?:[\w/+#.-]+\s+){0,4}?experience/gi;
/** Smallest "N years ... experience" a description asks for (lenient: "5+ years of X, 2 years of Y" = 2). */
export function yearsRequired(text: string): number | null {
  const ns = [...text.matchAll(YEARS)].map((m) => Number(m[1])).filter((n) => n > 0 && n <= 25);
  return ns.length ? Math.min(...ns) : null;
}

const TOP = /\b(principal|staff|director|head|vp|vice president|chief|cto|ceo)\b/i;
const ENTRY = /\b(intern|internship|trainee|junior|jr|graduate|fresh(er)?|entry)\b/i;
// shortcut: a bare country (or "remote") isn't narrowed further; a city or "City, Country" is. Extend the list for new regions.
const COUNTRY = /^(pakistan|india|bangladesh|uae|united arab emirates|saudi arabia|qatar|usa|us|united states|uk|united kingdom|canada|germany|europe|remote|anywhere|worldwide)$/i;

/** Why a job doesn't fit the search, or null when it does. */
export function misfit(job: { title: string; description: string; location: string; remote: boolean }, s: { location: string; includeRemote: boolean; experience: string }): string | null {
  const t = job.title;
  const years = yearsRequired(job.description);
  const senior = SENIOR.test(t) && !ENTRY.test(t);
  if (s.experience === "none" && (senior || (years ?? 0) >= 2)) return "needs experience";
  if (s.experience === "junior" && (senior || (years ?? 0) >= 4)) return "too senior";
  if (s.experience === "mid" && (TOP.test(t) || /\b(intern|internship|trainee)\b/i.test(t) || (years ?? 0) >= 8)) return "wrong level";
  if (s.experience === "senior" && ENTRY.test(t)) return "too junior";

  const city = s.location.split(",")[0].trim().toLowerCase();
  if (!city || COUNTRY.test(city)) return null;
  if (job.remote && s.includeRemote) return null;
  const loc = job.location.toLowerCase();
  if (!loc.trim()) return null; // boards queried for the city often leave it blank
  return city.split(/\s+/).every((w) => has(loc, w)) ? null : "other city";
}
