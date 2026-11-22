import { and, desc, eq, notInArray, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { eachLimit, type JobDef } from "@/lib/pipeline/run-job";
import { getSetting } from "@/lib/settings";
import { atsFromUrl, resolveCompanyDomain, siteDomain, upsertCompany } from "./domain";
import { emailKind, onSite } from "./emails";
import { hostOf } from "./html";
import { applyPattern, candidateEmails, DEFAULT_PATTERN, inferPattern, PATTERNS, splitName } from "./patterns";
import { findPeople } from "./people";
import { crawlSiteEmails } from "./site";
import { hasMx, smtpProbe, smtpProbeDisabled } from "./verify";

export type EmailStatus = "verified" | "pattern" | "site" | "guess" | "invalid" | "unknown";

export interface FindResult {
  companyId: number | null;
  found: number;
  message: string;
}

interface Draft {
  name: string;
  title: string;
  linkedinUrl: string | null;
  email: string | null;
  emailStatus: EmailStatus;
  source: string;
}

/** Saves without overwriting contacts the user typed in by hand. */
async function upsertContacts(userId: number, companyId: number, drafts: Draft[]): Promise<number> {
  if (!drafts.length) return 0;
  const c = schema.contacts;
  const rows = await db
    .insert(c)
    .values(drafts.map((d) => ({ ...d, userId, companyId })))
    .onConflictDoUpdate({
      target: [c.userId, c.companyId, c.name],
      set: {
        title: sql`coalesce(nullif(excluded.title, ''), ${c.title})`,
        linkedinUrl: sql`coalesce(excluded."linkedinUrl", ${c.linkedinUrl})`,
        email: sql`coalesce(excluded.email, ${c.email})`,
        emailStatus: sql`excluded."emailStatus"`,
      },
      setWhere: sql`${c.source} <> 'manual'`,
    })
    .returning({ id: c.id });
  return rows.length;
}

/** "jane.doe" -> "Jane Doe" (only for a.b-shaped locals). */
const nameFromLocal = (local: string) =>
  /^[a-z]{2,}[._-][a-z]{2,}$/.test(local) ? local.split(/[._-]/).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ") : null;

/**
 * Pick an email for a person: published on the site > SMTP-verified candidate > the company pattern.
 * Returns the pattern that a verified hit proves, so the company learns it.
 */
async function emailFor(
  first: string,
  last: string,
  domain: string,
  siteEmails: string[],
  pattern: string,
  patternKnown: boolean,
): Promise<{ email: string | null; status: EmailStatus; provenPattern?: string }> {
  const candidates = candidateEmails(first, last, domain);
  const published = candidates.find((e) => siteEmails.includes(e));
  if (published) return { email: published, status: "site", provenPattern: PATTERNS.find((p) => applyPattern(p, first, last, domain) === published) };
  const primary = applyPattern(pattern, first, last, domain);
  if (!primary) return { email: null, status: "unknown" };
  // Probe the pattern guess first, then up to two alternatives if the server says it doesn't exist.
  const tries = [primary, ...candidates.filter((e) => e !== primary)].slice(0, 3);
  let rejected = 0;
  for (const email of tries) {
    if (smtpProbeDisabled()) break;
    const r = await smtpProbe(email);
    if (r === "valid") return { email, status: "verified", provenPattern: PATTERNS.find((p) => applyPattern(p, first, last, domain) === email) };
    if (r !== "invalid") break; // catch_all / unknown: probing more tells us nothing
    rejected++;
  }
  if (rejected === tries.length) return { email: primary, status: "invalid" };
  return { email: primary, status: patternKnown ? "pattern" : "guess" };
}

/** Find people + emails at a company the user cares about and save them as the user's contacts. */
export async function findContactsForCompany(userId: number, companyId: number, jobTitle = ""): Promise<FindResult> {
  const c = schema.companies;
  let [company] = await db.select().from(c).where(eq(c.id, companyId));
  if (!company) return { companyId: null, found: 0, message: "Company not found" };

  if (!company.domain) {
    const domain = await resolveCompanyDomain(company.name, { userId });
    if (domain) {
      // Returns this row with the domain set, or the other row that already owns the domain.
      company = await upsertCompany(company.name, domain);
    }
  }
  if (!company.domain) {
    await db.update(c).set({ mxOk: false, updatedAt: new Date() }).where(eq(c.id, company.id));
    return { companyId: company.id, found: 0, message: `Couldn't find a website for ${company.name}` };
  }
  const domain = company.domain;
  const mxOk = await hasMx(domain);

  let siteEmails = company.siteEmails;
  if (!siteEmails.length) siteEmails = (await crawlSiteEmails(domain).catch(() => [])).filter((e) => onSite(e.split("@")[1], domain));
  const people = await findPeople(company.name, jobTitle, userId);

  // Pattern evidence: published personal addresses matched to found names, then bare address shapes.
  const known = siteEmails
    .filter((e) => emailKind(e) === "personal")
    .map((email) => {
      const p = people.map((x) => splitName(x.name)).find((n) => n && candidateEmails(n.first, n.last, domain).includes(email));
      return { email, first: p?.first, last: p?.last };
    });
  const evidence = company.emailPattern ?? inferPattern(known, domain);
  let pattern: string = evidence ?? DEFAULT_PATTERN;
  let patternKnown = !!evidence;

  const drafts: Draft[] = [];
  for (const person of people) {
    const n = splitName(person.name)!;
    const pick: { email: string | null; status: EmailStatus; provenPattern?: string } = mxOk ? await emailFor(n.first, n.last, domain, siteEmails, pattern, patternKnown) : { email: null, status: "unknown" as const };
    if (pick.provenPattern && !patternKnown) {
      pattern = pick.provenPattern;
      patternKnown = true;
    }
    drafts.push({ name: person.name, title: person.title, linkedinUrl: person.linkedinUrl, email: pick.email, emailStatus: pick.status, source: "search" });
  }

  const hiring = siteEmails.find((e) => emailKind(e) === "hiring");
  const general = siteEmails.find((e) => emailKind(e) === "general");
  if (hiring) drafts.push({ name: "Recruiting team", title: "Hiring inbox", linkedinUrl: null, email: hiring, emailStatus: "site", source: "site" });
  else if (general) drafts.push({ name: "General inbox", title: "Company inbox", linkedinUrl: null, email: general, emailStatus: "site", source: "site" });
  for (const email of siteEmails.filter((e) => emailKind(e) === "personal")) {
    const name = nameFromLocal(email.split("@")[0]);
    if (name && !drafts.some((d) => d.email === email || d.name.toLowerCase() === name.toLowerCase())) {
      drafts.push({ name, title: "", linkedinUrl: null, email, emailStatus: "site", source: "site" });
    }
  }

  await db
    .update(c)
    .set({ mxOk, siteEmails, emailPattern: patternKnown ? pattern : company.emailPattern, updatedAt: new Date() })
    .where(eq(c.id, company.id));
  const found = await upsertContacts(userId, company.id, drafts);
  const withEmail = drafts.filter((d) => d.email).length;
  return {
    companyId: company.id,
    found,
    message: `${company.name} (${domain}): ${people.length} people, ${siteEmails.length} site emails, ${withEmail} with email${mxOk ? "" : " (domain has no mail server)"}${smtpProbeDisabled() ? "; SMTP check unavailable (port 25 blocked)" : ""}`,
  };
}

export async function findContactsForJob(userId: number, jobId: number): Promise<FindResult> {
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
  if (!job) return { companyId: null, found: 0, message: "Job not found" };
  const domain = await resolveCompanyDomain(job.company, { jobUrl: job.url, applyUrl: job.applyUrl, companyDomain: job.companyDomain, userId });
  const ats = atsFromUrl(job.applyUrl) ?? atsFromUrl(job.url);
  const company = await upsertCompany(job.company, domain, { ats: ats?.ats, atsSlug: ats?.slug });
  return findContactsForCompany(userId, company.id, job.title);
}

/** For the UI: "stripe.com", "https://stripe.com/jobs" or "Stripe". */
export async function findContactsByInput(userId: number, input: string, role = ""): Promise<FindResult> {
  const raw = input.trim();
  const looksLikeDomain = /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(raw);
  let name = raw;
  let domain: string | null = null;
  if (looksLikeDomain) {
    domain = siteDomain(hostOf(raw.includes("://") ? raw : `https://${raw}`));
    const [existing] = await db.select().from(schema.companies).where(eq(schema.companies.domain, domain));
    name = existing?.name ?? domain.split(".")[0].replace(/^./, (ch) => ch.toUpperCase());
  } else {
    domain = await resolveCompanyDomain(raw, { userId });
  }
  const company = await upsertCompany(name, domain);
  return findContactsForCompany(userId, company.id, role);
}

/**
 * Every 20 min: for each user, the best jobs (saved, or fit ≥ apply.minScore) at companies where the user has
 * no contacts yet. A company already searched in the last day with nothing found is skipped
 * (shortcut: shared per company across users, so another user waits a day; track per-user attempts if that bites).
 */
export const contactsJob: JobDef = {
  id: "contacts",
  title: "Find hirers and emails for top jobs",
  schedule: "*/20 * * * *",
  async run({ limit, userId }) {
    const perUser = limit ?? 5;
    const users = userId ? [{ id: userId }] : await db.select({ id: schema.users.id }).from(schema.users);
    let processed = 0;
    let succeeded = 0;
    let failed = 0;
    const notes: string[] = [];
    await eachLimit(users, async (u) => {
      const { minScore } = await getSetting(u.id, "apply");
      const uj = schema.userJobs;
      const j = schema.jobs;
      const fit = sql<number>`coalesce(${uj.aiScore}, ${uj.score})`;
      const candidates = await db
        .select({ jobId: j.id, company: j.company, companyDomain: j.companyDomain })
        .from(uj)
        .innerJoin(j, eq(j.id, uj.jobId))
        .where(and(eq(uj.userId, u.id), notInArray(uj.status, ["hidden", "rejected"]), or(eq(uj.status, "saved"), sql`${fit} >= ${minScore}`)))
        .orderBy(desc(fit))
        .limit(40);
      const doneCompanies = new Set<string>();
      let ran = 0;
      for (const cand of candidates) {
        if (ran >= perUser) break;
        const key = cand.company.toLowerCase();
        if (doneCompanies.has(key)) continue;
        doneCompanies.add(key);
        const [company] = await db
          .select()
          .from(schema.companies)
          .where(
            cand.companyDomain
              ? or(eq(schema.companies.domain, siteDomain(cand.companyDomain)), sql`lower(${schema.companies.name}) = ${key}`)
              : sql`lower(${schema.companies.name}) = ${key}`,
          )
          .limit(1);
        if (company) {
          const [has] = await db
            .select({ id: schema.contacts.id })
            .from(schema.contacts)
            .where(and(eq(schema.contacts.userId, u.id), eq(schema.contacts.companyId, company.id)))
            .limit(1);
          if (has) continue;
          if (company.mxOk !== null && company.updatedAt > new Date(Date.now() - 86_400_000)) continue;
        }
        ran++;
        processed++;
        try {
          const r = await findContactsForJob(u.id, cand.jobId);
          if (r.found > 0) succeeded++;
          notes.push(r.message);
        } catch (err) {
          failed++;
          notes.push(`${cand.company}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    });
    return { processed, succeeded, failed, message: notes.slice(0, 10).join(" | ") || "Nothing to do" };
  },
};

/** Contacts for the page, with their company. */
export async function listContacts(userId: number) {
  return db
    .select({ contact: schema.contacts, company: schema.companies })
    .from(schema.contacts)
    .leftJoin(schema.companies, eq(schema.companies.id, schema.contacts.companyId))
    .where(eq(schema.contacts.userId, userId))
    .orderBy(schema.companies.name, schema.contacts.name);
}

