import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { aiAvailable, askJson } from "@/lib/ai";
import { pickCv } from "@/lib/cv/pick";
import { getSetting } from "@/lib/settings";
import { buildVars, renderTemplate, validateDraft } from "./templates";

/** Best contact first. Invalid/unknown-without-email contacts are never picked. */
const STATUS_RANK: Record<string, number> = { verified: 0, pattern: 1, site: 2, guess: 3, unknown: 4 };

export function rankContacts<T extends { email: string | null; emailStatus: string }>(list: T[]): T[] {
  return list
    .filter((c) => c.email && c.emailStatus !== "invalid")
    .sort((a, b) => (STATUS_RANK[a.emailStatus] ?? 9) - (STATUS_RANK[b.emailStatus] ?? 9));
}

const compress = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);

const AiDraft = z.object({ subject: z.string().min(3).max(120), body: z.string().min(20) });

type Job = typeof schema.jobs.$inferSelect;
type Contact = typeof schema.contacts.$inferSelect;

async function compose(userId: number, contact: Contact, job: Job | null, companyName: string): Promise<{ emailId: number } | { error: string }> {
  if (!contact.email) return { error: "Contact has no email" };
  const [profile] = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, userId));
  if (!profile?.fullName.trim()) return { error: "Fill in your name on the Profile page first" };
  const settings = await getSetting(userId, "email");
  const ai = await getSetting(userId, "ai");

  const vars = buildVars({
    contactName: contact.name,
    fullName: profile.fullName,
    role: job?.title,
    company: job?.company ?? companyName,
    headline: profile.headline,
    summary: profile.summary,
    links: profile.links,
  });
  let subject = renderTemplate(settings.subjectTemplate, vars);
  let body = renderTemplate(settings.bodyTemplate, vars);
  let generatedBy: "ai" | "template" = "template";

  const cv = await pickCv(userId, { title: job?.title ?? profile.headline, description: job?.description ?? "" });

  if (ai.useAiForEmails && (await aiAvailable(userId))) {
    const profileBrief = compress(
      [profile.headline, profile.summary, profile.skills.length ? `Skills: ${profile.skills.slice(0, 25).join(", ")}` : ""].filter(Boolean).join(". "),
      800,
    );
    const draft = await askJson({
      userId,
      task: "write_email",
      tier: "smart",
      maxTokens: 500,
      temperature: 0.5,
      schema: AiDraft,
      system:
        `You write short cold emails from a job seeker to a hiring manager or recruiter. Tone: ${ai.tone}. ` +
        `Rules: under 120 words; greet by first name; mention ONE concrete detail about the company or role from the job text; ` +
        `mention ONE matching achievement or skill from the candidate profile (never invent facts); one clear ask (short chat); ` +
        `sign off with the candidate's full name; no placeholders, no brackets, no links unless given. ` +
        `Return {"subject": string, "body": string}.`,
      user: [
        `Candidate: ${profile.fullName}`,
        `Profile: ${profileBrief}`,
        vars.links ? `Links (may include at the end): ${vars.links}` : "",
        `Recipient: ${contact.name || "unknown name"}${contact.title ? `, ${contact.title}` : ""} at ${vars.company}`,
        job ? `Role: ${job.title} (${job.location || "location n/a"})` : "No specific role: ask about relevant openings.",
        job?.description ? `Job text: ${compress(job.description, 1200)}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
      mock: () => ({ subject: `${vars.role} at ${vars.company}`, body: `Hi ${vars.firstName},\n\nMock AI email about ${vars.company}.\n\nThanks,\n${profile.fullName}` }),
    });
    if (draft && !validateDraft(draft, { mustInclude: [profile.fullName] })) {
      ({ subject, body } = draft);
      generatedBy = "ai";
    }
  }

  const problem = validateDraft({ subject, body });
  if (problem) return { error: `Template problem: ${problem}. Fix it in Cold email → Mailbox.` };

  const [row] = await db
    .insert(schema.emails)
    .values({ userId, contactId: contact.id, jobId: job?.id ?? null, cvId: cv?.cvId ?? null, toEmail: contact.email.toLowerCase(), subject, body, status: "draft", generatedBy })
    .returning({ id: schema.emails.id });
  return { emailId: row.id };
}

async function existingFor(userId: number, contactId: number, jobId: number | null) {
  const rows = await db
    .select({ id: schema.emails.id, jobId: schema.emails.jobId })
    .from(schema.emails)
    .where(and(eq(schema.emails.userId, userId), eq(schema.emails.contactId, contactId), ne(schema.emails.status, "cancelled")));
  return rows.find((r) => r.jobId === jobId);
}

/** Draft a cold email for a job. Picks the best contact at the job's company when contactId is omitted. */
export async function draftEmailForJob(userId: number, jobId: number, contactId?: number): Promise<{ emailId: number } | { error: string }> {
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
  if (!job) return { error: "Job not found" };
  let contact: Contact | undefined;
  if (contactId) {
    [contact] = await db.select().from(schema.contacts).where(and(eq(schema.contacts.id, contactId), eq(schema.contacts.userId, userId)));
    if (!contact) return { error: "Contact not found" };
  } else {
    const company = job.companyDomain
      ? (await db.select().from(schema.companies).where(eq(schema.companies.domain, job.companyDomain)))[0]
      : (await db.select().from(schema.companies).where(eq(schema.companies.name, job.company)))[0];
    if (!company) return { error: `No contacts found for ${job.company} yet. Run "Find contacts" first.` };
    const list = await db.select().from(schema.contacts).where(and(eq(schema.contacts.userId, userId), eq(schema.contacts.companyId, company.id)));
    contact = rankContacts(list)[0];
    if (!contact) return { error: `No usable email for anyone at ${job.company}` };
  }
  const dup = await existingFor(userId, contact.id, job.id);
  if (dup) return { emailId: dup.id };
  return compose(userId, contact, job, job.company);
}

/** Draft a general cold email to a contact (no specific job). */
export async function draftEmailForContact(userId: number, contactId: number): Promise<{ emailId: number } | { error: string }> {
  const [contact] = await db.select().from(schema.contacts).where(and(eq(schema.contacts.id, contactId), eq(schema.contacts.userId, userId)));
  if (!contact) return { error: "Contact not found" };
  const dup = await existingFor(userId, contact.id, null);
  if (dup) return { emailId: dup.id };
  const company = contact.companyId ? (await db.select().from(schema.companies).where(eq(schema.companies.id, contact.companyId)))[0] : undefined;
  return compose(userId, contact, null, company?.name ?? "");
}
