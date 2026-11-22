import { randomUUID } from "node:crypto";
import nodemailer, { type Transporter } from "nodemailer";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { decrypt } from "@/lib/crypto";
import { env } from "@/lib/env";
import { eachLimit } from "@/lib/pipeline/run-job";
import { getSetting, type Settings } from "@/lib/settings";
import { FOOTER, textToHtml } from "./templates";

export function transportFor(s: Settings["email"]): Transporter {
  if (!s.fromEmail || !s.passwordEnc) throw new Error("Mailbox not set up (Cold email → Mailbox)");
  return nodemailer.createTransport({
    host: s.smtpHost,
    port: s.smtpPort,
    secure: s.smtpSecure,
    auth: { user: s.fromEmail, pass: decrypt(s.passwordEnc).replace(/\s+/g, "") },
    connectionTimeout: 20_000,
    socketTimeout: 30_000,
  });
}

const fromHeader = (s: Settings["email"]) => (s.fromName ? `"${s.fromName.replace(/"/g, "")}" <${s.fromEmail}>` : s.fromEmail);

export function startOfUtcDay(now: Date): Date {
  const d = new Date(now);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

/** Why this user can't send right now, or null. Pure apart from the inputs. */
export function sendBlocker(s: Settings["email"], now: Date, sentToday: number, lastSentAt: Date | null): string | null {
  const h = now.getHours();
  if (h < s.sendWindowStartHour || h >= s.sendWindowEndHour) return `outside send window (${s.sendWindowStartHour}:00-${s.sendWindowEndHour}:00)`;
  if (sentToday >= s.dailyCap) return `daily cap of ${s.dailyCap} reached`;
  if (lastSentAt && now.getTime() - lastSentAt.getTime() < s.minGapMinutes * 60_000) return `waiting ${s.minGapMinutes} min between sends`;
  return null;
}

const SENT_STATES = ["sent", "replied", "bounced"];

async function suppressed(userId: number, email: string): Promise<boolean> {
  const domain = email.split("@")[1] ?? "";
  const rows = await db
    .select({ v: schema.suppressions.value })
    .from(schema.suppressions)
    .where(and(eq(schema.suppressions.userId, userId), inArray(schema.suppressions.value, [email.toLowerCase(), domain.toLowerCase()])));
  return rows.length > 0;
}

export interface SendOptions {
  now?: Date;
  dryRun?: boolean;
  /** Tests inject a jsonTransport here. */
  transport?: (s: Settings["email"]) => Transporter;
  userId?: number;
}

/** Send due queued emails, respecting each user's window, daily cap, gap and suppression list. */
export async function sendQueued(limitPerUser = 5, opts: SendOptions = {}) {
  const now = opts.now ?? new Date();
  const dryRun = opts.dryRun ?? env.DRY_RUN;
  const due = and(eq(schema.emails.status, "queued"), or(isNull(schema.emails.scheduledFor), lte(schema.emails.scheduledFor, now)));
  const users = await db
    .selectDistinct({ userId: schema.emails.userId })
    .from(schema.emails)
    .where(opts.userId ? and(due, eq(schema.emails.userId, opts.userId)) : due);
  const out = { processed: 0, succeeded: 0, failed: 0, notes: [] as string[] };

  // Users in parallel (each has its own mailbox); one user's queue stays sequential for the send gap.
  await eachLimit(users, async ({ userId }) => {
    const s = await getSetting(userId, "email");
    let transport: Transporter | null = null;
    const [{ n: sentToday }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.emails)
      .where(and(eq(schema.emails.userId, userId), inArray(schema.emails.status, SENT_STATES), gte(schema.emails.sentAt, startOfUtcDay(now))));
    const [last] = await db
      .select({ sentAt: schema.emails.sentAt })
      .from(schema.emails)
      .where(and(eq(schema.emails.userId, userId), inArray(schema.emails.status, SENT_STATES)))
      .orderBy(desc(schema.emails.sentAt))
      .limit(1);
    let count = sentToday;
    let lastSentAt = last?.sentAt ?? null;
    const queue = await db.select().from(schema.emails).where(and(due, eq(schema.emails.userId, userId))).orderBy(asc(schema.emails.createdAt)).limit(limitPerUser);

    for (const email of queue) {
      const blocker = sendBlocker(s, now, count, lastSentAt);
      if (blocker) {
        out.notes.push(`user ${userId}: ${blocker}`);
        break;
      }
      out.processed++;
      if (await suppressed(userId, email.toEmail)) {
        await db.update(schema.emails).set({ status: "cancelled", error: "suppressed" }).where(eq(schema.emails.id, email.id));
        continue;
      }
      try {
        let subject = email.subject;
        const headers: Record<string, string> = {};
        if (email.followUpOf) {
          const [orig] = await db.select().from(schema.emails).where(eq(schema.emails.id, email.followUpOf));
          if (orig?.status === "replied") {
            await db.update(schema.emails).set({ status: "cancelled", error: "they replied" }).where(eq(schema.emails.id, email.id));
            continue;
          }
          if (orig?.messageId) Object.assign(headers, { "In-Reply-To": orig.messageId, References: orig.messageId });
          if (orig && !/^re:/i.test(subject)) subject = `Re: ${orig.subject}`;
        }
        const text = `${email.body}\n\n${s.signature ? `${s.signature}\n\n` : ""}${FOOTER}`;
        const attachments = [];
        if (email.cvId && !email.followUpOf) {
          const [cv] = await db.select().from(schema.cvs).where(and(eq(schema.cvs.id, email.cvId), eq(schema.cvs.userId, userId)));
          if (cv) attachments.push({ filename: cv.filename, content: cv.content, contentType: cv.mime });
        }
        let messageId: string;
        if (dryRun) {
          messageId = `<dry-run-${randomUUID()}@jobingo>`;
        } else {
          transport ??= (opts.transport ?? transportFor)(s);
          const info = await transport.sendMail({ from: fromHeader(s), to: email.toEmail, subject, text, html: textToHtml(text), headers, attachments });
          const rejected = (info.rejected ?? []) as (string | { address: string })[];
          if (rejected.length) throw new Error(`Recipient rejected: ${rejected.map((r) => (typeof r === "string" ? r : r.address)).join(", ")}`);
          messageId = info.messageId;
        }
        await db.update(schema.emails).set({ status: "sent", sentAt: now, messageId, subject, dryRun, error: null }).where(eq(schema.emails.id, email.id));
        count++;
        lastSentAt = now;
        out.succeeded++;
      } catch (err) {
        out.failed++;
        await db
          .update(schema.emails)
          .set({ status: "failed", error: (err instanceof Error ? err.message : String(err)).slice(0, 500) })
          .where(eq(schema.emails.id, email.id));
      }
    }
    transport?.close();
  });
  return out;
}

/** Settings button: verifies the SMTP login and mails the user's own address. Always real (ignores DRY_RUN). */
export async function sendTestEmail(userId: number): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  try {
    const s = await getSetting(userId, "email");
    const t = transportFor(s);
    await t.verify();
    const info = await t.sendMail({
      from: fromHeader(s),
      to: s.fromEmail,
      subject: "Jobingo mailbox test",
      text: `Your mailbox works. Jobingo can send cold emails from ${s.fromEmail}.\n\nSMTP: ${s.smtpHost}:${s.smtpPort}\nSent: ${new Date().toISOString()}`,
    });
    t.close();
    return { ok: true, messageId: info.messageId };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
