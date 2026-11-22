/**
 * Free, rule-based job fit (0-100). Runs on every new job; only the top few ever reach the AI rerank.
 * Weights: title vs search keywords 40, skills 30, location/remote 10, job type 10, recency 10; seniority mismatch -35.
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
  search: { keywords: string; location: string; remoteOnly: boolean; jobType: string; excludeKeywords: string };
  /** Extra title terms (e.g. from CV target roles). */
  titleTerms?: string[];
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

  const excluded = ctx.search.excludeKeywords
    .split(/[,\n]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .find((x) => has(text, x));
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

  const wantsJunior = want === "internship" || JUNIOR_WANTED.test(ctx.search.keywords);
  if (wantsJunior && SENIOR.test(job.title) && !JUNIOR_WANTED.test(job.title)) {
    score -= 35;
    reasons.push("too senior");
  }
  if (want === "internship" && !/\bintern|co-?op|trainee|student/i.test(title) && job.jobType !== "internship") {
    score -= 15;
    reasons.push("not an internship");
  }

  return { score: Math.max(0, Math.min(100, Math.round(score))), reasons };
}
