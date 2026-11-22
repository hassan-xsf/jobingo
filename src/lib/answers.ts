import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";

/**
 * Answer bank: every application question answered once is reused forever, so AI only ever sees questions
 * that are genuinely new. Keys are normalized so "Are you legally authorized to work in the US?*" and
 * "are you legally authorised to work in the us" collide.
 */

const STOP = new Set(["the", "a", "an", "please", "your", "you", "do", "are", "is", "to", "of", "in", "for", "and", "or", "if", "any", "what", "this"]);

export function normalizeQuestion(q: string): string {
  return q
    .toLowerCase()
    .replace(/authoris/g, "authoriz")
    .replace(/\(optional\)|\(required\)|\*/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .join(" ")
    .slice(0, 200);
}

/** Saved answers for these questions, keyed by the original question text. Bumps `uses`. */
export async function lookupAnswers(userId: number, questions: string[]): Promise<Map<string, string>> {
  const byKey = new Map(questions.map((q) => [normalizeQuestion(q), q]));
  const keys = [...byKey.keys()].filter(Boolean);
  const out = new Map<string, string>();
  if (!keys.length) return out;
  const rows = await db
    .select()
    .from(schema.answers)
    .where(and(eq(schema.answers.userId, userId), inArray(schema.answers.questionKey, keys)));
  for (const r of rows) out.set(byKey.get(r.questionKey)!, r.answer);
  if (rows.length) {
    await db
      .update(schema.answers)
      .set({ uses: sql`${schema.answers.uses} + 1` })
      .where(inArray(schema.answers.id, rows.map((r) => r.id)));
  }
  return out;
}

/** Upsert. A user-written answer is never overwritten by an AI one. */
export async function saveAnswer(userId: number, question: string, answer: string, source: "user" | "ai" | "profile" = "user") {
  const questionKey = normalizeQuestion(question);
  if (!questionKey || !answer.trim()) return;
  await db
    .insert(schema.answers)
    .values({ userId, questionKey, question: question.trim().slice(0, 500), answer: answer.trim(), source })
    .onConflictDoUpdate({
      target: [schema.answers.userId, schema.answers.questionKey],
      set: { answer: answer.trim(), source, updatedAt: new Date() },
      setWhere: source === "user" ? undefined : sql`${schema.answers.source} <> 'user'`,
    });
}
