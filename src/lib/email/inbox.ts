import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { ImapFlow, type FetchMessageObject } from "imapflow";
import { db, schema } from "@/db";
import { decrypt } from "@/lib/crypto";
import { eachLimit } from "@/lib/pipeline/run-job";
import { getSetting, type Settings } from "@/lib/settings";

/**
 * Replies and bounces, read-only over IMAP (nothing marked or deleted). Parsers ported from LEDO src/lib/inbox.
 * shortcut: re-reads the last LOOKBACK_DAYS every run instead of keeping a UID cursor (settings.ts is frozen);
 * every update is idempotent, so the cost is bandwidth only. Add a cursor if mailboxes get big.
 */
const LOOKBACK_DAYS = 3;
const SOURCE_BYTES = 64 * 1024;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

export type Headers = Map<string, string[]>;

export function parseHeaders(source: string): Headers {
  const end = source.search(/\r?\n\r?\n/);
  const block = (end < 0 ? source : source.slice(0, end)).replace(/\r?\n[ \t]+/g, " ");
  const headers: Headers = new Map();
  for (const line of block.split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    headers.set(key, [...(headers.get(key) ?? []), line.slice(i + 1).trim()]);
  }
  return headers;
}

const header = (h: Headers, name: string) => h.get(name)?.[0] ?? "";

export function isAutoReply(h: Headers, subject: string): boolean {
  const auto = header(h, "auto-submitted").toLowerCase();
  if (auto && auto !== "no") return true;
  if (h.has("x-autoreply") || h.has("x-autorespond") || /auto_reply/i.test(header(h, "precedence"))) return true;
  return /\b(out of (the )?office|automatic reply|auto[- ]?(reply|response)|autoreply|away from (the )?office|on vacation)\b/i.test(subject);
}

export function isBounce(h: Headers, from: string, subject = ""): boolean {
  return (
    /^(mailer-daemon|postmaster)@/i.test(from) ||
    h.has("x-failed-recipients") ||
    /report-type="?delivery-status/i.test(header(h, "content-type")) ||
    /^(delivery status notification|undeliverable|mail delivery (failed|subsystem))/i.test(subject)
  );
}

export function bouncedRecipients(source: string, h: Headers, ignore: Set<string> = new Set()): string[] {
  const body = source.slice(Math.max(0, source.search(/\r?\n\r?\n/))).replace(/=\r?\n/g, "");
  let found = [
    ...header(h, "x-failed-recipients").split(","),
    ...[...body.matchAll(/^(?:final|original)-recipient:\s*rfc822;\s*<?([^\s>]+)>?/gim)].map((m) => m[1]),
  ]
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.includes("@"));
  if (!found.length) found = (body.match(EMAIL_RE) ?? []).map((s) => s.toLowerCase());
  return [...new Set(found)].filter((a) => !ignore.has(a) && !/^(mailer-daemon|postmaster)@/.test(a));
}

export function bounceReason(source: string): string {
  const diag = /^diagnostic-code:\s*(?:smtp;\s*)?(.+)$/im.exec(source)?.[1];
  return (diag ?? /^status:\s*(\d\.\d+\.\d+)/im.exec(source)?.[1] ?? "bounced").trim().slice(0, 200);
}

/** Message-ids this message refers to, with and without angle brackets. */
export function referencedIds(inReplyTo: string | undefined, h: Headers): string[] {
  const ids = `${inReplyTo ?? ""} ${header(h, "references")}`.match(/<[^>]+>/g) ?? [];
  return [...ids, ...ids.map((i) => i.slice(1, -1))];
}

type Outcome = "reply" | "bounce" | null;

/** Apply one inbound message to this user's emails. Exported for tests. */
export async function handleMessage(userId: number, msg: { source: string; from: string; subject: string; inReplyTo?: string }, ours: Set<string>): Promise<Outcome> {
  const h = parseHeaders(msg.source);
  const from = msg.from.toLowerCase();
  if (!from || ours.has(from)) return null;
  const mine = eq(schema.emails.userId, userId);

  if (isBounce(h, from, msg.subject)) {
    const recipients = bouncedRecipients(msg.source, h, ours);
    if (!recipients.length) return null;
    const rows = await db
      .select({ id: schema.emails.id, to: schema.emails.toEmail })
      .from(schema.emails)
      .where(and(mine, eq(schema.emails.status, "sent"), inArray(sql`lower(${schema.emails.toEmail})`, recipients)));
    if (!rows.length) return null;
    const reason = bounceReason(msg.source);
    await db.update(schema.emails).set({ status: "bounced", error: `bounced: ${reason}` }).where(inArray(schema.emails.id, rows.map((r) => r.id)));
    for (const to of new Set(rows.map((r) => r.to.toLowerCase()))) {
      await db.insert(schema.suppressions).values({ userId, value: to, reason: "bounced" }).onConflictDoNothing();
      await db.update(schema.emails).set({ status: "cancelled", error: "address bounced" }).where(and(mine, eq(schema.emails.toEmail, to), eq(schema.emails.status, "queued")));
      await db.update(schema.contacts).set({ emailStatus: "invalid" }).where(and(eq(schema.contacts.userId, userId), eq(schema.contacts.email, to)));
    }
    return "bounce";
  }
  if (isAutoReply(h, msg.subject)) return null;

  const ids = referencedIds(msg.inReplyTo, h);
  let [hit] = ids.length
    ? await db
        .select({ id: schema.emails.id, to: schema.emails.toEmail })
        .from(schema.emails)
        .where(and(mine, inArray(schema.emails.messageId, ids), isNotNull(schema.emails.sentAt)))
        .limit(1)
    : [];
  if (!hit) {
    [hit] = await db
      .select({ id: schema.emails.id, to: schema.emails.toEmail })
      .from(schema.emails)
      .where(and(mine, eq(sql`lower(${schema.emails.toEmail})`, from), inArray(schema.emails.status, ["sent", "replied"])))
      .limit(1);
  }
  if (!hit) return null;
  const to = hit.to.toLowerCase();
  // The whole thread to this address counts as replied; pending follow-ups are dropped.
  await db
    .update(schema.emails)
    .set({ status: "replied", repliedAt: sql`coalesce(${schema.emails.repliedAt}, now())` })
    .where(and(mine, eq(sql`lower(${schema.emails.toEmail})`, to), eq(schema.emails.status, "sent")));
  await db
    .update(schema.emails)
    .set({ status: "cancelled", error: "they replied" })
    .where(and(mine, eq(sql`lower(${schema.emails.toEmail})`, to), inArray(schema.emails.status, ["queued", "draft"]), ne(schema.emails.id, hit.id)));
  return "reply";
}

async function readMailbox(userId: number, s: Settings["email"]) {
  const client = new ImapFlow({
    host: s.imapHost,
    port: s.imapPort,
    secure: true,
    auth: { user: s.fromEmail, pass: decrypt(s.passwordEnc).replace(/\s+/g, "") },
    logger: false,
  });
  const counts = { messages: 0, replies: 0, bounces: 0 };
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      const uids = await client.search({ since: new Date(Date.now() - LOOKBACK_DAYS * 86_400_000) }, { uid: true });
      const messages: FetchMessageObject[] = uids && uids.length ? await client.fetchAll(uids, { uid: true, envelope: true, source: { maxLength: SOURCE_BYTES } }, { uid: true }) : [];
      const ours = new Set([s.fromEmail.toLowerCase()]);
      for (const m of messages) {
        counts.messages++;
        const outcome = await handleMessage(
          userId,
          { source: m.source?.toString("utf8") ?? "", from: m.envelope?.from?.[0]?.address ?? "", subject: m.envelope?.subject ?? "", inReplyTo: m.envelope?.inReplyTo },
          ours,
        );
        if (outcome === "reply") counts.replies++;
        if (outcome === "bounce") counts.bounces++;
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return counts;
}

/** Every user who has a mailbox and at least one sent (non-dry-run) email. */
export async function checkInboxes() {
  const users = await db
    .selectDistinct({ userId: schema.emails.userId })
    .from(schema.emails)
    .where(and(eq(schema.emails.status, "sent"), eq(schema.emails.dryRun, false)));
  const out = { processed: 0, succeeded: 0, failed: 0, notes: [] as string[] };
  await eachLimit(users, async ({ userId }) => {
    const s = await getSetting(userId, "email");
    if (!s.fromEmail || !s.passwordEnc) return;
    out.processed++;
    try {
      const c = await readMailbox(userId, s);
      out.succeeded++;
      out.notes.push(`user ${userId}: ${c.messages} msgs, ${c.replies} replies, ${c.bounces} bounces`);
    } catch (err) {
      out.failed++;
      out.notes.push(`user ${userId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  return out;
}
