import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { extractKeywords } from "./keywords";

const STOP = new Set(["and", "or", "the", "a", "an", "of", "for", "in", "to", "with", "at", "cv", "resume", "roles", "role", "jobs", "job", "my", "i", "ii", "iii"]);

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map((w) => w.replace(/^\.+|\.+$/g, ""))
    .filter((w) => w.length > 1 && !STOP.has(w));

/** 0-100 fit of one CV for one job. No AI: role words vs title (60), skill overlap vs description (40). */
export function scoreCvForJob(
  cv: { keywords: string[]; targetRoles: string; label: string },
  job: { title: string; description: string },
): number {
  const roleWords = new Set(words(`${cv.targetRoles} ${cv.label}`));
  const titleWords = words(job.title);
  const titleHits = titleWords.filter((w) => roleWords.has(w) || roleWords.has(w.replace(/s$/, ""))).length;
  const roleScore = titleWords.length ? Math.min(1, titleHits / Math.min(titleWords.length, 3)) : 0;

  const jobKw = extractKeywords(`${job.title}\n${job.description}`);
  const cvKw = new Set(cv.keywords);
  const kwHits = jobKw.filter((k) => cvKw.has(k)).length;
  const kwScore = jobKw.length ? Math.min(1, kwHits / Math.min(jobKw.length, 12)) : 0;

  return Math.round(roleScore * 60 + kwScore * 40);
}

/** Best of the user's CVs for this job; falls back to the default CV, then the newest. Null if the user has none. */
export async function pickCv(userId: number, job: { title: string; description: string }): Promise<{ cvId: number; score: number } | null> {
  const rows = await db
    .select({ id: schema.cvs.id, keywords: schema.cvs.keywords, targetRoles: schema.cvs.targetRoles, label: schema.cvs.label, isDefault: schema.cvs.isDefault })
    .from(schema.cvs)
    .where(eq(schema.cvs.userId, userId))
    .orderBy(desc(schema.cvs.createdAt), desc(schema.cvs.id));
  if (!rows.length) return null;
  const scored = rows.map((cv) => ({ cv, score: scoreCvForJob(cv, job) }));
  // Ties go to the default CV, then the newest.
  const best = scored.reduce((a, b) => (b.score > a.score || (b.score === a.score && b.cv.isDefault && !a.cv.isDefault) ? b : a));
  if (best.score > 0) return { cvId: best.cv.id, score: best.score };
  const fallback = scored.find((s) => s.cv.isDefault) ?? scored[0];
  return { cvId: fallback.cv.id, score: fallback.score };
}
