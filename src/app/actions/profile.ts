"use server";

import { revalidatePath } from "next/cache";
import { and, desc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { normalizeQuestion, saveAnswer } from "@/lib/answers";
import { extractCvText, MAX_CV_BYTES } from "@/lib/cv/extract";
import { extractKeywords } from "@/lib/cv/keywords";
import { FACT_KEYS } from "@/lib/cv/facts";
import { parseCvIntoProfile } from "@/lib/cv/parse";
import { fail, ok, toFailure, zodMessage, type ActionResult } from "./result";

const str = (max: number) => z.string().trim().max(max).default("");
const profileSchema = z.object({
  fullName: str(200),
  email: z.union([z.literal(""), z.string().trim().email().max(200)]).default(""),
  phone: str(50),
  location: str(200),
  headline: str(200),
  summary: str(2000),
  linkedin: str(300),
  github: str(300),
  portfolio: str(300),
  website: str(300),
  twitter: str(300),
  skills: str(3000),
});

const s = (fd: FormData, k: string) => (typeof fd.get(k) === "string" ? (fd.get(k) as string) : undefined);

export async function saveProfile(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const parsed = profileSchema.safeParse(Object.fromEntries([...profileSchema.keyof().options].map((k) => [k, s(fd, k)])));
    if (!parsed.success) return fail(zodMessage(parsed.error));
    const { linkedin, github, portfolio, website, twitter, skills, ...rest } = parsed.data;
    const links = Object.fromEntries(Object.entries({ linkedin, github, portfolio, website, twitter }).filter(([, v]) => v));
    const facts: Record<string, string> = {};
    for (const k of FACT_KEYS) {
      const v = s(fd, `fact_${k}`)?.trim().slice(0, 500);
      if (v) facts[k] = v;
    }
    const ck = fd.getAll("custom_key");
    const cv = fd.getAll("custom_value");
    ck.forEach((k, i) => {
      const key = String(k).trim().slice(0, 100);
      const val = String(cv[i] ?? "").trim().slice(0, 500);
      if (key && val) facts[key] = val;
    });
    const values = {
      ...rest,
      links,
      facts,
      skills: [...new Set(skills.split(",").map((x) => x.trim()).filter(Boolean))].slice(0, 100),
    };
    await db
      .insert(schema.profiles)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: schema.profiles.userId, set: { ...values, updatedAt: new Date() } });
    revalidatePath("/profile");
    return ok("Profile saved");
  } catch (err) {
    return toFailure(err);
  }
}

// Label is optional: an empty one becomes the file name.
const cvMeta = z.object({ label: str(100), targetRoles: str(300) });
const labelFrom = (filename: string) => filename.replace(/\.[^.]+$/, "").slice(0, 100) || "CV";

export async function uploadCv(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const meta = cvMeta.safeParse({ label: s(fd, "label"), targetRoles: s(fd, "targetRoles") });
    if (!meta.success) return fail(zodMessage(meta.error));
    const file = fd.get("file");
    if (!(file instanceof File) || !file.size) return fail("Choose a CV file");
    if (file.size > MAX_CV_BYTES) return fail("CV is larger than 5 MB");
    const buf = Buffer.from(await file.arrayBuffer());
    const text = await extractCvText(buf, file.type, file.name);
    const label = meta.data.label || labelFrom(file.name);
    const existing = await db.select({ id: schema.cvs.id }).from(schema.cvs).where(eq(schema.cvs.userId, userId)).limit(1);
    const first = existing.length === 0;
    await db.insert(schema.cvs).values({
      userId,
      label,
      targetRoles: meta.data.targetRoles,
      filename: file.name.slice(0, 200),
      mime: file.type || "application/octet-stream",
      content: buf,
      text,
      keywords: extractKeywords(`${text}\n${meta.data.targetRoles}`),
      isDefault: first,
    });
    let message = `Uploaded "${label}"${text ? "" : " (no text could be read from it)"}`;
    if (first && text) {
      const { filled, usedAi } = await parseCvIntoProfile(userId, text);
      if (filled.length) message += `. Filled ${filled.length} profile field${filled.length === 1 ? "" : "s"} from it${usedAi ? " (AI)" : ""}`;
    }
    revalidatePath("/profile");
    return ok(message);
  } catch (err) {
    return toFailure(err);
  }
}

const idOf = (fd: FormData) => z.coerce.number().int().positive().parse(fd.get("id"));

export async function updateCv(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const id = idOf(fd);
    const meta = cvMeta.safeParse({ label: s(fd, "label"), targetRoles: s(fd, "targetRoles") });
    if (!meta.success) return fail(zodMessage(meta.error));
    const [cv] = await db.select({ text: schema.cvs.text, filename: schema.cvs.filename }).from(schema.cvs).where(and(eq(schema.cvs.id, id), eq(schema.cvs.userId, userId)));
    if (!cv) return fail("CV not found");
    await db
      .update(schema.cvs)
      .set({ ...meta.data, label: meta.data.label || labelFrom(cv.filename), keywords: extractKeywords(`${cv.text}\n${meta.data.targetRoles}`) })
      .where(and(eq(schema.cvs.id, id), eq(schema.cvs.userId, userId)));
    revalidatePath("/profile");
    return ok("CV updated");
  } catch (err) {
    return toFailure(err);
  }
}

export async function setDefaultCv(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const id = idOf(fd);
    const [cv] = await db.select({ id: schema.cvs.id }).from(schema.cvs).where(and(eq(schema.cvs.id, id), eq(schema.cvs.userId, userId)));
    if (!cv) return fail("CV not found");
    await db.transaction(async (tx) => {
      await tx.update(schema.cvs).set({ isDefault: false }).where(and(eq(schema.cvs.userId, userId), ne(schema.cvs.id, id)));
      await tx.update(schema.cvs).set({ isDefault: true }).where(eq(schema.cvs.id, id));
    });
    revalidatePath("/profile");
    return ok("Default CV set");
  } catch (err) {
    return toFailure(err);
  }
}

export async function deleteCv(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const id = idOf(fd);
    const [gone] = await db.delete(schema.cvs).where(and(eq(schema.cvs.id, id), eq(schema.cvs.userId, userId))).returning({ isDefault: schema.cvs.isDefault });
    if (!gone) return fail("CV not found");
    if (gone.isDefault) {
      const [next] = await db.select({ id: schema.cvs.id }).from(schema.cvs).where(eq(schema.cvs.userId, userId)).orderBy(desc(schema.cvs.createdAt)).limit(1);
      if (next) await db.update(schema.cvs).set({ isDefault: true }).where(eq(schema.cvs.id, next.id));
    }
    revalidatePath("/profile");
    return ok("CV deleted");
  } catch (err) {
    return toFailure(err);
  }
}

const answerSchema = z.object({ question: z.string().trim().min(2, "Question is required").max(500), answer: z.string().trim().min(1, "Answer is required").max(5000) });

export async function saveAnswerAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const parsed = answerSchema.safeParse({ question: s(fd, "question"), answer: s(fd, "answer") });
    if (!parsed.success) return fail(zodMessage(parsed.error));
    const rawId = fd.get("id");
    if (rawId) {
      const id = idOf(fd);
      const questionKey = normalizeQuestion(parsed.data.question);
      if (!questionKey) return fail("Question is too generic");
      const clash = await db
        .select({ id: schema.answers.id })
        .from(schema.answers)
        .where(and(eq(schema.answers.userId, userId), eq(schema.answers.questionKey, questionKey), ne(schema.answers.id, id)));
      if (clash.length) return fail("Another saved answer already covers this question");
      const [row] = await db
        .update(schema.answers)
        .set({ ...parsed.data, questionKey, source: "user", updatedAt: new Date() })
        .where(and(eq(schema.answers.id, id), eq(schema.answers.userId, userId)))
        .returning({ id: schema.answers.id });
      if (!row) return fail("Answer not found");
    } else {
      await saveAnswer(userId, parsed.data.question, parsed.data.answer, "user");
    }
    revalidatePath("/profile");
    return ok("Answer saved");
  } catch (err) {
    return toFailure(err);
  }
}

export async function deleteAnswer(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    await db.delete(schema.answers).where(and(eq(schema.answers.id, idOf(fd)), eq(schema.answers.userId, userId)));
    revalidatePath("/profile");
    return ok("Answer deleted");
  } catch (err) {
    return toFailure(err);
  }
}
