import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { getSetting } from "@/lib/settings";
import { buildVars, renderTemplate } from "./templates";

/**
 * Queue one template follow-up (no AI) per sent original that got no reply after followUpAfterDays.
 * Only originals (followUpOf null) are followed up; the chain length is counted by followUpOf = original.id.
 */
export async function queueFollowUps(now = new Date()) {
  const originals = await db
    .select()
    .from(schema.emails)
    .where(and(eq(schema.emails.status, "sent"), isNull(schema.emails.followUpOf), eq(schema.emails.dryRun, false)));
  const out = { processed: 0, succeeded: 0, failed: 0 };
  const cache = new Map<number, Awaited<ReturnType<typeof load>>>();
  async function load(userId: number) {
    const [profile] = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, userId));
    return { s: await getSetting(userId, "email"), profile };
  }
  for (const e of originals) {
    if (!cache.has(e.userId)) cache.set(e.userId, await load(e.userId));
    const { s, profile } = cache.get(e.userId)!;
    if (s.maxFollowUps <= 0 || !profile?.fullName) continue;
    const children = await db
      .select({ sentAt: schema.emails.sentAt, status: schema.emails.status, createdAt: schema.emails.createdAt })
      .from(schema.emails)
      .where(eq(schema.emails.followUpOf, e.id));
    if (children.length >= s.maxFollowUps || children.some((c) => c.status === "queued" || c.status === "draft")) continue;
    if (children.some((c) => c.status === "replied")) continue;
    const lastAt = [e.sentAt, ...children.map((c) => c.sentAt)].filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0];
    if (!lastAt || now.getTime() - lastAt.getTime() < s.followUpAfterDays * 86_400_000) continue;
    out.processed++;
    const [contact] = e.contactId ? await db.select().from(schema.contacts).where(eq(schema.contacts.id, e.contactId)) : [];
    const [job] = e.jobId ? await db.select().from(schema.jobs).where(eq(schema.jobs.id, e.jobId)) : [];
    const vars = buildVars({ contactName: contact?.name, fullName: profile.fullName, role: job?.title, company: job?.company, links: profile.links });
    await db.insert(schema.emails).values({
      userId: e.userId,
      contactId: e.contactId,
      jobId: e.jobId,
      toEmail: e.toEmail,
      subject: `Re: ${e.subject}`,
      body: renderTemplate(s.followUpTemplate, vars),
      status: "queued",
      generatedBy: "template",
      followUpOf: e.id,
    });
    out.succeeded++;
  }
  return out;
}
