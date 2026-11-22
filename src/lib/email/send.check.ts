// Live-DB self-check for the cold email pipeline. Never sends real mail (jsonTransport). Run: npx tsx src/lib/email/send.check.ts
process.env.AI_MOCK = "true";
import assert from "node:assert/strict";
import nodemailer, { type SendMailOptions } from "nodemailer";

const { db, schema, sqlClient } = await import("@/db");
const { eq, and } = await import("drizzle-orm");
const { encrypt } = await import("@/lib/crypto");
const { setSetting, SETTING_DEFAULTS } = await import("@/lib/settings");
const { sendQueued, sendBlocker } = await import("./send");
const { draftEmailForContact, draftEmailForJob, rankContacts } = await import("./compose");
const { handleMessage } = await import("./inbox");
const { queueFollowUps } = await import("./followup");

// pure
const base = { ...SETTING_DEFAULTS.email, sendWindowStartHour: 9, sendWindowEndHour: 17, dailyCap: 2, minGapMinutes: 6 };
const at = (h: number) => new Date(2030, 0, 2, h, 0, 0);
assert.match(sendBlocker(base, at(8), 0, null)!, /window/);
assert.match(sendBlocker(base, at(17), 0, null)!, /window/);
assert.equal(sendBlocker(base, at(9), 0, null), null);
assert.match(sendBlocker(base, at(10), 2, null)!, /cap/);
assert.match(sendBlocker(base, at(10), 0, new Date(at(10).getTime() - 60_000))!, /waiting/);
assert.deepEqual(rankContacts([{ email: "a@x", emailStatus: "guess" }, { email: "b@x", emailStatus: "invalid" }, { email: null, emailStatus: "verified" }, { email: "c@x", emailStatus: "verified" }]).map((c) => c.email), ["c@x", "a@x"]);

const sent: SendMailOptions[] = [];
const transport = () => {
  const t = nodemailer.createTransport({ jsonTransport: true });
  const orig = t.sendMail.bind(t);
  t.sendMail = ((m: SendMailOptions) => {
    sent.push(m);
    return orig(m);
  }) as typeof t.sendMail;
  return t;
};

const username = `test_a7_${Date.now()}`;
const [user] = await db.insert(schema.users).values({ username, passwordHash: "x:y" }).returning();
const domain = `${username}.example`;
const [company] = await db.insert(schema.companies).values({ name: "Acme Test", domain }).returning();
try {
  const userId = user.id;
  await db.insert(schema.profiles).values({ userId, fullName: "Ali Khan", headline: "CS student who ships Node APIs", skills: ["node", "postgres"] });
  await db.insert(schema.cvs).values({ userId, label: "Backend", targetRoles: "backend node", filename: "ali.pdf", mime: "application/pdf", content: Buffer.from("%PDF-test"), text: "node postgres backend", keywords: ["node", "postgres", "backend"], isDefault: true });
  await setSetting(userId, "email", { fromEmail: "ali@test.invalid", fromName: "Ali", passwordEnc: encrypt("app pass"), sendWindowStartHour: 0, sendWindowEndHour: 24, dailyCap: 2, minGapMinutes: 6, followUpAfterDays: 5, maxFollowUps: 1 });
  const [c1] = await db.insert(schema.contacts).values({ userId, companyId: company.id, name: "Jane Doe", title: "Recruiter", email: `jane@${domain}`, emailStatus: "verified", source: "manual" }).returning();
  const [c2] = await db.insert(schema.contacts).values({ userId, companyId: company.id, name: "Bob Roe", email: `bob@${domain}`, emailStatus: "pattern", source: "manual" }).returning();
  const [c3] = await db.insert(schema.contacts).values({ userId, companyId: company.id, name: "Sup Pressed", email: `sup@${domain}`, emailStatus: "guess", source: "manual" }).returning();
  const [job] = await db.insert(schema.jobs).values({ source: "test", fingerprint: `${username}-job`, url: "https://x.test/j", title: "Backend Intern", company: "Acme Test", companyDomain: domain, description: "Node and Postgres APIs" }).returning();

  // compose: AI mock path, contact auto-pick (verified first), dedupe
  const d1 = await draftEmailForJob(userId, job.id);
  assert.ok("emailId" in d1, JSON.stringify(d1));
  const again = await draftEmailForJob(userId, job.id);
  assert.ok("emailId" in again && again.emailId === d1.emailId, "dedupes same contact+job");
  const [e1] = await db.select().from(schema.emails).where(eq(schema.emails.id, d1.emailId));
  assert.equal(e1.toEmail, `jane@${domain}`);
  assert.equal(e1.generatedBy, "ai");
  assert.ok(e1.cvId, "CV picked");
  const d2 = await draftEmailForContact(userId, c2.id);
  const d3 = await draftEmailForContact(userId, c3.id);
  assert.ok("emailId" in d2 && "emailId" in d3);

  await db.insert(schema.suppressions).values({ userId, value: `sup@${domain}` });
  await db.update(schema.emails).set({ status: "queued" }).where(eq(schema.emails.userId, userId));

  const t0 = new Date();
  let r = await sendQueued(5, { now: t0, dryRun: false, transport, userId });
  assert.equal(r.succeeded, 1, `first run sends one then gap blocks: ${JSON.stringify(r)}`);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].attachments?.length, 1, "CV attached");
  assert.ok(String(sent[0].text).includes("won't follow up"));
  r = await sendQueued(5, { now: new Date(t0.getTime() + 60_000), dryRun: false, transport, userId });
  assert.equal(r.succeeded, 0, "gap");
  r = await sendQueued(5, { now: new Date(t0.getTime() + 7 * 60_000), dryRun: false, transport, userId });
  // second queued in createdAt order is bob; then sup would be next but cap/gap stop it
  assert.equal(r.succeeded, 1);
  r = await sendQueued(5, { now: new Date(t0.getTime() + 14 * 60_000), dryRun: false, transport, userId });
  assert.equal(r.succeeded, 0, "daily cap 2");
  assert.ok(r.notes.some((n) => /cap/.test(n)));

  // suppression: raise cap, sup gets cancelled
  await setSetting(userId, "email", { dailyCap: 10 });
  r = await sendQueued(5, { now: new Date(t0.getTime() + 21 * 60_000), dryRun: false, transport, userId });
  const [sup] = await db.select().from(schema.emails).where(eq(schema.emails.id, (d3 as { emailId: number }).emailId));
  assert.equal(sup.status, "cancelled");
  assert.equal(sup.error, "suppressed");

  // dry run
  const [dry] = await db.insert(schema.emails).values({ userId, toEmail: `dry@${domain}`, subject: "s", body: "b", status: "queued" }).returning();
  await sendQueued(5, { now: new Date(t0.getTime() + 28 * 60_000), dryRun: true, transport, userId });
  const [dryRow] = await db.select().from(schema.emails).where(eq(schema.emails.id, dry.id));
  assert.equal(dryRow.status, "sent");
  assert.ok(dryRow.dryRun && dryRow.messageId?.startsWith("<dry-run-"));
  assert.equal(sent.length, 2, "dry run sent nothing");

  // inbox: reply by In-Reply-To; bounce for bob
  const [jane] = await db.select().from(schema.emails).where(eq(schema.emails.id, d1.emailId));
  const ours = new Set(["ali@test.invalid"]);
  assert.equal(await handleMessage(userId, { source: `In-Reply-To: ${jane.messageId}\r\n\r\nthanks`, from: "someone.else@other.test", subject: "Re: hi", inReplyTo: jane.messageId! }, ours), "reply");
  const [janeAfter] = await db.select().from(schema.emails).where(eq(schema.emails.id, d1.emailId));
  assert.equal(janeAfter.status, "replied");
  assert.ok(janeAfter.repliedAt);
  assert.equal(await handleMessage(userId, { source: "Auto-Submitted: auto-replied\r\n\r\naway", from: `jane@${domain}`, subject: "Out of office" }, ours), null);
  const bounceSrc = `Content-Type: multipart/report; report-type=delivery-status\r\n\r\nFinal-Recipient: rfc822; bob@${domain}\r\nDiagnostic-Code: smtp; 550 5.1.1 user unknown\r\n`;
  assert.equal(await handleMessage(userId, { source: bounceSrc, from: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)" }, ours), "bounce");
  const [bob] = await db.select().from(schema.emails).where(eq(schema.emails.id, (d2 as { emailId: number }).emailId));
  assert.equal(bob.status, "bounced");
  const supRows = await db.select().from(schema.suppressions).where(and(eq(schema.suppressions.userId, userId), eq(schema.suppressions.value, `bob@${domain}`)));
  assert.equal(supRows.length, 1);
  const [bobContact] = await db.select().from(schema.contacts).where(eq(schema.contacts.id, c2.id));
  assert.equal(bobContact.emailStatus, "invalid");

  // follow-up: a fresh sent original with no reply, 6 days later
  const [orig] = await db.insert(schema.emails).values({ userId, contactId: c1.id, jobId: job.id, toEmail: `fresh@${domain}`, subject: "Backend Intern at Acme Test", body: "b", status: "sent", messageId: "<orig-1@test>", sentAt: new Date(Date.now() - 6 * 86_400_000) }).returning();
  const f = await queueFollowUps();
  assert.ok(f.succeeded >= 1);
  const ups = await db.select().from(schema.emails).where(eq(schema.emails.followUpOf, orig.id));
  assert.equal(ups.length, 1);
  assert.equal(ups[0].status, "queued");
  assert.ok(ups[0].body.includes("following up"));
  assert.equal((await queueFollowUps()).succeeded, 0, "no duplicate follow-up");
  sent.length = 0;
  await sendQueued(5, { now: new Date(t0.getTime() + 35 * 60_000), dryRun: false, transport, userId });
  const fuMail = sent.find((m) => m.to === `fresh@${domain}`);
  assert.ok(fuMail, "follow-up sent");
  assert.equal((fuMail!.headers as Record<string, string>)["In-Reply-To"], "<orig-1@test>");
  assert.equal(fuMail!.attachments?.length ?? 0, 0, "no CV on follow-up");

  console.log("send.check ok");
} finally {
  await db.delete(schema.users).where(eq(schema.users.id, user.id));
  await db.delete(schema.companies).where(eq(schema.companies.id, company.id));
  await db.delete(schema.jobs).where(eq(schema.jobs.fingerprint, `${username}-job`));
  await sqlClient.end();
}
