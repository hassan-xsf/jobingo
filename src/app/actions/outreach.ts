"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, like } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { encrypt } from "@/lib/crypto";
import { requireUserId } from "@/lib/current-user";
import { draftEmailForContact, draftEmailForJob } from "@/lib/email/compose";
import { sendTestEmail } from "@/lib/email/send";
import { validateDraft } from "@/lib/email/templates";
import { setSetting } from "@/lib/settings";
import { coldEmailOff } from "./cold-email";
import { fail, ok, toFailure, zodMessage, type ActionResult } from "./result";

const done = (msg: string) => {
  revalidatePath("/outreach");
  return ok(msg);
};
const idOf = (fd: FormData) => z.coerce.number().int().positive().parse(fd.get("id"));

/** Draft card: intent=save | approve. */
export async function saveDraft(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const userId = await requireUserId();
    const p = z
      .object({ id: z.coerce.number().int().positive(), subject: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(5000), cvId: z.string().optional(), intent: z.enum(["save", "approve"]) })
      .safeParse(Object.fromEntries(fd));
    if (!p.success) return fail(zodMessage(p.error));
    const { id, subject, body, intent } = p.data;
    const cvId = p.data.cvId ? Number(p.data.cvId) : null;
    if (cvId) {
      const [cv] = await db.select({ id: schema.cvs.id }).from(schema.cvs).where(and(eq(schema.cvs.id, cvId), eq(schema.cvs.userId, userId)));
      if (!cv) return fail("CV not found");
    }
    if (intent === "approve") {
      const problem = validateDraft({ subject, body });
      if (problem) return fail(problem);
    }
    const r = await db
      .update(schema.emails)
      .set({ subject, body, cvId, ...(intent === "approve" ? { status: "queued" } : {}) })
      .where(and(eq(schema.emails.id, id), eq(schema.emails.userId, userId), eq(schema.emails.status, "draft")))
      .returning({ id: schema.emails.id });
    if (!r.length) return fail("Draft not found");
    return done(intent === "approve" ? "Queued. It goes out in the next send window." : "Saved");
  } catch (err) {
    return toFailure(err);
  }
}

export async function approveAll(_prev?: ActionResult | null, _fd?: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const userId = await requireUserId();
    const drafts = await db.select().from(schema.emails).where(and(eq(schema.emails.userId, userId), eq(schema.emails.status, "draft")));
    const good = drafts.filter((d) => !validateDraft(d)).map((d) => d.id);
    if (good.length) await db.update(schema.emails).set({ status: "queued" }).where(inArray(schema.emails.id, good));
    const bad = drafts.length - good.length;
    return done(`Queued ${good.length}${bad ? `; ${bad} need edits first` : ""}`);
  } catch (err) {
    return toFailure(err);
  }
}

export async function deleteDraft(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const userId = await requireUserId();
    await db.delete(schema.emails).where(and(eq(schema.emails.id, idOf(fd)), eq(schema.emails.userId, userId), eq(schema.emails.status, "draft")));
    return done("Deleted");
  } catch (err) {
    return toFailure(err);
  }
}

export async function cancelQueued(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const userId = await requireUserId();
    await db
      .update(schema.emails)
      .set({ status: "draft" })
      .where(and(eq(schema.emails.id, idOf(fd)), eq(schema.emails.userId, userId), eq(schema.emails.status, "queued")));
    return done("Moved back to drafts");
  } catch (err) {
    return toFailure(err);
  }
}

/** ?contact=<id>[&job=<id>] button. */
export async function createDraft(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const userId = await requireUserId();
    const contactId = z.coerce.number().int().positive().parse(fd.get("contactId"));
    const jobId = fd.get("jobId") ? z.coerce.number().int().positive().parse(fd.get("jobId")) : null;
    const r = jobId ? await draftEmailForJob(userId, jobId, contactId) : await draftEmailForContact(userId, contactId);
    if ("error" in r) return fail(r.error);
    return done("Draft ready below");
  } catch (err) {
    return toFailure(err);
  }
}

const PRESETS = {
  gmail: { smtpHost: "smtp.gmail.com", smtpPort: 465, smtpSecure: true, imapHost: "imap.gmail.com", imapPort: 993 },
  outlook: { smtpHost: "smtp-mail.outlook.com", smtpPort: 587, smtpSecure: false, imapHost: "outlook.office365.com", imapPort: 993 },
} as const;

const hour = z.coerce.number().int().min(0).max(24);
const MailboxForm = z.object({
  provider: z.enum(["gmail", "outlook", "smtp"]),
  fromName: z.string().trim().max(100),
  fromEmail: z.string().trim().toLowerCase().email(),
  password: z.string().max(200).optional(),
  smtpHost: z.string().trim().max(200).optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpSecure: z.string().optional(),
  imapHost: z.string().trim().max(200).optional(),
  imapPort: z.coerce.number().int().min(1).max(65535).optional(),
  dailyCap: z.coerce.number().int().min(1).max(200),
  sendWindowStartHour: hour,
  sendWindowEndHour: hour,
  minGapMinutes: z.coerce.number().int().min(0).max(600),
  followUpAfterDays: z.coerce.number().int().min(1).max(60),
  maxFollowUps: z.coerce.number().int().min(0).max(3),
  signature: z.string().max(1000),
  subjectTemplate: z.string().trim().min(1).max(200),
  bodyTemplate: z.string().trim().min(1).max(5000),
  followUpTemplate: z.string().trim().min(1).max(5000),
});

export async function saveMailbox(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const userId = await requireUserId();
    const p = MailboxForm.safeParse(Object.fromEntries(fd));
    if (!p.success) return fail(zodMessage(p.error));
    const { password, provider, smtpSecure, ...rest } = p.data;
    if (rest.sendWindowEndHour <= rest.sendWindowStartHour) return fail("Send window end must be after start");
    const hosts =
      provider === "smtp"
        ? { smtpHost: rest.smtpHost ?? "", smtpPort: rest.smtpPort ?? 587, smtpSecure: smtpSecure === "on", imapHost: rest.imapHost ?? "", imapPort: rest.imapPort ?? 993 }
        : PRESETS[provider];
    if (!hosts.smtpHost) return fail("SMTP host is required for a custom provider");
    await setSetting(userId, "email", { ...rest, ...hosts, provider, ...(password?.trim() ? { passwordEnc: encrypt(password.trim()) } : {}) });
    return done("Mailbox saved");
  } catch (err) {
    return toFailure(err);
  }
}

export async function sendTest(_prev?: ActionResult | null, _fd?: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  const userId = await requireUserId();
  const r = await sendTestEmail(userId);
  return r.ok ? ok("Test email sent to your own address. Check your inbox.") : fail(`Test failed: ${r.error}`);
}

export async function addSuppression(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const userId = await requireUserId();
    const value = z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^([^\s@]+@)?[a-z0-9.-]+\.[a-z]{2,}$/, "Enter an email or a domain")
      .parse(fd.get("value"));
    await db.insert(schema.suppressions).values({ userId, value, reason: "manual" }).onConflictDoNothing();
    await db
      .update(schema.emails)
      .set({ status: "cancelled", error: "suppressed" })
      .where(
        and(
          eq(schema.emails.userId, userId),
          inArray(schema.emails.status, ["draft", "queued"]),
          value.includes("@") ? eq(schema.emails.toEmail, value) : like(schema.emails.toEmail, `%@${value}`),
        ),
      );
    return done(`Won't email ${value}`);
  } catch (err) {
    return err instanceof z.ZodError ? fail(zodMessage(err)) : toFailure(err);
  }
}

export async function removeSuppression(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const userId = await requireUserId();
    await db.delete(schema.suppressions).where(and(eq(schema.suppressions.userId, userId), eq(schema.suppressions.value, String(fd.get("value") ?? ""))));
    return done("Removed");
  } catch (err) {
    return toFailure(err);
  }
}
