import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { aiAvailable, askJson } from "@/lib/ai";
import { getSetting } from "@/lib/settings";

export interface RerankItem {
  jobId: number;
  title: string;
  company: string;
  location: string;
  description: string;
}

const REQ = /\b(require|requirement|qualif|must|experience|skills?|you have|you'll need|looking for|proficien|knowledge|degree|years)\b/i;

/** ≤ max chars, requirement-ish lines first: what decides fit, not company fluff. */
export function compressDescription(text: string, max = 600): string {
  const lines = text
    .split(/\n|(?<=[.!?])\s+(?=[A-Z•\-*])/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 15);
  const ordered = [...lines.filter((l) => REQ.test(l)), ...lines.filter((l) => !REQ.test(l))];
  let out = "";
  for (const l of ordered) {
    if (out.length + l.length + 1 > max) {
      if (!out) out = l.slice(0, max);
      break;
    }
    out += (out ? " " : "") + l;
  }
  return out;
}

const Result = z.object({
  jobs: z.array(z.object({ id: z.coerce.number(), score: z.coerce.number().min(0).max(100), reason: z.string() })),
});

/**
 * ONE fast-tier call for up to settings.ai.rerankTopN jobs. Writes aiScore/aiReason on user_jobs.
 * Returns what was scored; [] if the user has no AI key or the call failed (rule scores stand).
 */
export async function aiRerank(userId: number, items: RerankItem[]): Promise<{ jobId: number; score: number; reason: string }[]> {
  if (!items.length || !(await aiAvailable(userId))) return [];
  const { rerankTopN } = await getSetting(userId, "ai");
  const batch = items.slice(0, Math.max(1, rerankTopN));
  const [p] = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, userId));
  const profile = [p?.headline, p?.summary, p?.skills?.length ? `Skills: ${p.skills.join(", ")}` : "", p?.location ? `Based in ${p.location}` : ""]
    .filter(Boolean)
    .join(". ")
    .slice(0, 800);

  const ids = new Set(batch.map((b) => b.jobId));
  const res = await askJson({
    userId,
    task: "rerank_jobs",
    tier: "fast",
    maxTokens: 60 + batch.length * 45,
    system:
      "You rate how well a candidate fits job postings. Score 0-100 (80+ strong fit, 50-79 worth applying, <50 poor). Judge required skills, seniority and location. Reason: one short clause, max 120 chars.",
    user: `Candidate: ${profile || "(no profile)"}\n\nJobs:\n${batch
      .map((b) => `[${b.jobId}] ${b.title} @ ${b.company} (${b.location || "n/a"}): ${compressDescription(b.description)}`)
      .join("\n")}\n\nReturn {"jobs":[{"id":<number>,"score":<0-100>,"reason":"..."}]} for every job.`,
    schema: Result,
    mock: () => ({ jobs: batch.map((b) => ({ id: b.jobId, score: 70, reason: "mock rerank" })) }),
  });
  if (!res) return [];
  const out = res.jobs.filter((r) => ids.has(r.id)).map((r) => ({ jobId: r.id, score: Math.round(r.score), reason: r.reason.slice(0, 140) }));
  for (const r of out) {
    await db
      .update(schema.userJobs)
      .set({ aiScore: r.score, aiReason: r.reason, updatedAt: new Date() })
      .where(and(eq(schema.userJobs.userId, userId), eq(schema.userJobs.jobId, r.jobId)));
  }
  return out;
}
