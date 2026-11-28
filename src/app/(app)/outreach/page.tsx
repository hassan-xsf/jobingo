import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { Inbox, Mail, Send } from "lucide-react";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { getSetting } from "@/lib/settings";
import { env } from "@/lib/env";
import { startOfUtcDay } from "@/lib/email/send";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";
import { EmptyState, Expandable, Kbd, LinkTabs, PageHeader, Pre, StatCard, TableWrap } from "@/components/ui/misc";
import { DryRunBadge, GeneratedByBadge, StatusPill } from "@/components/ui/status-pill";
import { formatDateTime } from "@/components/format";
import {
  addSuppression,
  approveAll,
  cancelQueued,
  createDraft,
  deleteDraft,
  removeSuppression,
  saveDraft,
  saveMailbox,
  sendTest,
} from "@/app/actions/outreach";

export const metadata = { title: "Cold email" };

const TABS = ["drafts", "queue", "sent", "mailbox", "suppressions"] as const;
type Tab = (typeof TABS)[number];

export default async function OutreachPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!env.COLD_EMAIL) return <PageHeader title="Cold email is coming soon" description="Contacts and cold email are turned off on this server for now." />;
  const userId = await requireUserId();
  const sp = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(sp.tab ?? "") ? (sp.tab as Tab) : "drafts";
  const s = await getSetting(userId, "email");

  const counts = await db
    .select({ status: schema.emails.status, n: sql<number>`count(*)::int` })
    .from(schema.emails)
    .where(eq(schema.emails.userId, userId))
    .groupBy(schema.emails.status);
  const count = (...st: string[]) => counts.filter((c) => st.includes(c.status)).reduce((a, c) => a + c.n, 0);
  const [{ n: today }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.emails)
    .where(and(eq(schema.emails.userId, userId), inArray(schema.emails.status, ["sent", "replied", "bounced"]), gte(schema.emails.sentAt, startOfUtcDay(new Date()))));
  const sentTotal = count("sent", "replied", "bounced");

  const contactId = Number(sp.contact) || null;
  const [prefill] = contactId
    ? await db.select().from(schema.contacts).where(and(eq(schema.contacts.id, contactId), eq(schema.contacts.userId, userId)))
    : [];

  return (
    <>
      <PageHeader
        title="Cold email"
        description="Short, personal emails to recruiters and hiring managers, sent from your own mailbox with your CV attached. Review drafts, approve, and Jobingo paces them inside your send window."
        meta={env.DRY_RUN ? <DryRunBadge /> : null}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Sent today" value={`${today} / ${s.dailyCap}`} sub={`${s.sendWindowStartHour}:00–${s.sendWindowEndHour}:00, ${s.minGapMinutes} min apart`} icon={<Send />} />
        <StatCard label="Drafts" value={count("draft")} icon={<Mail />} />
        <StatCard label="Queued" value={count("queued")} />
        <StatCard
          label="Reply rate"
          value={sentTotal ? `${Math.round((count("replied") / sentTotal) * 100)}%` : "—"}
          sub={`${count("replied")} replies, ${count("bounced")} bounces`}
          icon={<Inbox />}
          tone="green"
        />
      </div>

      {prefill ? (
        <Card className="mb-5">
          <CardBody className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px]">
              Write a cold email to <b>{prefill.name || prefill.email}</b>
              {prefill.title ? `, ${prefill.title}` : ""} {prefill.email ? <span className="text-muted">({prefill.email})</span> : <span className="text-tone-red">(no email yet)</span>}
            </p>
            <ActionForm action={createDraft} className="flex items-center gap-2">
              <input type="hidden" name="contactId" value={prefill.id} />
              {sp.job ? <input type="hidden" name="jobId" value={sp.job} /> : null}
              <SubmitButton pendingLabel="Writing…" disabled={!prefill.email}>
                Create draft
              </SubmitButton>
            </ActionForm>
          </CardBody>
        </Card>
      ) : null}

      {!s.fromEmail || !s.passwordEnc ? (
        <p className="mb-4 rounded-md border border-tone-amber/30 bg-tone-amber/10 px-3 py-2 text-xs text-tone-amber">
          No mailbox connected yet. Set it up in the <a className="underline" href="/outreach?tab=mailbox">Mailbox</a> tab before approving drafts.
        </p>
      ) : null}

      <LinkTabs
        className="mb-4"
        active={tab}
        items={[
          { key: "drafts", label: "Drafts", href: "/outreach?tab=drafts", count: count("draft") },
          { key: "queue", label: "Queue", href: "/outreach?tab=queue", count: count("queued") },
          { key: "sent", label: "Sent", href: "/outreach?tab=sent", count: count("sent", "replied", "bounced", "failed", "cancelled") },
          { key: "mailbox", label: "Mailbox", href: "/outreach?tab=mailbox" },
          { key: "suppressions", label: "Do not contact", href: "/outreach?tab=suppressions" },
        ]}
      />

      {tab === "drafts" ? <Drafts userId={userId} /> : null}
      {tab === "queue" ? <Queue userId={userId} /> : null}
      {tab === "sent" ? <Sent userId={userId} /> : null}
      {tab === "mailbox" ? <Mailbox s={s} /> : null}
      {tab === "suppressions" ? <Suppressions userId={userId} /> : null}
    </>
  );
}

async function emailRows(userId: number, statuses: string[], limit = 100) {
  return db
    .select({ e: schema.emails, contactName: schema.contacts.name, contactTitle: schema.contacts.title, jobTitle: schema.jobs.title, company: schema.jobs.company })
    .from(schema.emails)
    .leftJoin(schema.contacts, eq(schema.contacts.id, schema.emails.contactId))
    .leftJoin(schema.jobs, eq(schema.jobs.id, schema.emails.jobId))
    .where(and(eq(schema.emails.userId, userId), inArray(schema.emails.status, statuses)))
    .orderBy(desc(schema.emails.createdAt))
    .limit(limit);
}

async function Drafts({ userId }: { userId: number }) {
  const rows = await emailRows(userId, ["draft"]);
  const cvs = await db.select({ id: schema.cvs.id, label: schema.cvs.label }).from(schema.cvs).where(eq(schema.cvs.userId, userId));
  if (!rows.length)
    return (
      <Card>
        <EmptyState icon={<Mail />} title="No drafts" description="Open a contact (Contacts page) or a job and choose “Write cold email” to create one." />
      </Card>
    );
  return (
    <div className="space-y-4">
      <ActionForm action={approveAll} className="flex items-center justify-end gap-2">
        <SubmitButton variant="secondary">Approve all {rows.length}</SubmitButton>
      </ActionForm>
      {rows.map(({ e, contactName, contactTitle, jobTitle, company }) => (
        <Card key={e.id}>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                To {contactName || e.toEmail} <span className="font-normal text-muted">&lt;{e.toEmail}&gt;</span>
                <GeneratedByBadge value={e.generatedBy} />
              </span>
            }
            description={[contactTitle, jobTitle && `${jobTitle} at ${company}`].filter(Boolean).join(" · ") || undefined}
            actions={
              <ActionForm action={deleteDraft} confirm="Delete this draft?">
                <input type="hidden" name="id" value={e.id} />
                <SubmitButton variant="ghost" size="xs">
                  Delete
                </SubmitButton>
              </ActionForm>
            }
          />
          <CardBody>
            <ActionForm action={saveDraft} className="space-y-3">
              <input type="hidden" name="id" value={e.id} />
              <Field label="Subject" htmlFor={`subj-${e.id}`}>
                <Input id={`subj-${e.id}`} name="subject" defaultValue={e.subject} maxLength={120} required />
              </Field>
              <Field label="Body" htmlFor={`body-${e.id}`} hint="A one-line “not the right person” footer and your signature are added on send.">
                <Textarea id={`body-${e.id}`} name="body" defaultValue={e.body} rows={9} required />
              </Field>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <Field label="Attach CV" htmlFor={`cv-${e.id}`} className="w-60">
                  <Select id={`cv-${e.id}`} name="cvId" defaultValue={e.cvId ? String(e.cvId) : ""}>
                    <option value="">No attachment</option>
                    {cvs.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="flex gap-2">
                  <SubmitButton variant="secondary" name="intent" value="save">
                    Save
                  </SubmitButton>
                  <SubmitButton name="intent" value="approve">
                    Approve & queue
                  </SubmitButton>
                </div>
              </div>
            </ActionForm>
          </CardBody>
        </Card>
      ))}
    </div>
  );
}

async function Queue({ userId }: { userId: number }) {
  const rows = await emailRows(userId, ["queued"]);
  if (!rows.length)
    return (
      <Card>
        <EmptyState icon={<Send />} title="Nothing queued" description="Approved drafts and follow-ups wait here until the next send slot." />
      </Card>
    );
  return (
    <Card>
      <TableWrap>
        <table className="w-full text-[13px]">
          <thead className="text-left text-2xs uppercase text-subtle">
            <tr>
              <th className="px-4 py-2">To</th>
              <th className="px-4 py-2">Subject</th>
              <th className="px-4 py-2">Type</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ e, contactName }) => (
              <tr key={e.id} className="border-t border-border">
                <td className="px-4 py-2">
                  {contactName || e.toEmail}
                  <div className="text-2xs text-muted">{e.toEmail}</div>
                </td>
                <td className="px-4 py-2">{e.subject}</td>
                <td className="px-4 py-2 text-muted">{e.followUpOf ? "Follow-up" : "First email"}</td>
                <td className="px-4 py-2 text-right">
                  <ActionForm action={cancelQueued}>
                    <input type="hidden" name="id" value={e.id} />
                    <SubmitButton variant="ghost" size="xs">
                      Back to drafts
                    </SubmitButton>
                  </ActionForm>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Card>
  );
}

async function Sent({ userId }: { userId: number }) {
  const rows = await emailRows(userId, ["sent", "replied", "bounced", "failed", "cancelled"], 200);
  if (!rows.length)
    return (
      <Card>
        <EmptyState icon={<Inbox />} title="Nothing sent yet" />
      </Card>
    );
  return (
    <Card>
      <TableWrap>
        <table className="w-full text-[13px]">
          <thead className="text-left text-2xs uppercase text-subtle">
            <tr>
              <th className="px-4 py-2">Status</th>
              <th className="px-4 py-2">To</th>
              <th className="px-4 py-2">Subject</th>
              <th className="px-4 py-2">Sent</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ e, contactName }) => (
              <tr key={e.id} className="border-t border-border align-top">
                <td className="space-x-1 px-4 py-2">
                  <StatusPill status={e.status} />
                  {e.dryRun ? <DryRunBadge /> : null}
                </td>
                <td className="px-4 py-2">
                  {contactName || e.toEmail}
                  <div className="text-2xs text-muted">{e.toEmail}</div>
                </td>
                <td className="max-w-md px-4 py-2">
                  <Expandable summary={`${e.followUpOf ? "↳ " : ""}${e.subject}`}>
                    <Pre>{e.body}</Pre>
                    {e.error ? <p className="mt-1 text-2xs text-tone-red">{e.error}</p> : null}
                  </Expandable>
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-muted">
                  {formatDateTime(e.sentAt)}
                  {e.repliedAt ? <div className="text-2xs text-tone-green">replied {formatDateTime(e.repliedAt)}</div> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Card>
  );
}

function Mailbox({ s }: { s: Awaited<ReturnType<typeof getSetting<"email">>> }) {
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
      <Card>
        <CardHeader title="Mailbox" description="Emails go out from your own account so replies land in your inbox." />
        <CardBody>
          <ActionForm action={saveMailbox} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Provider" htmlFor="provider" hint="Gmail and Outlook fill the server settings for you.">
                <Select id="provider" name="provider" defaultValue={s.provider}>
                  <option value="gmail">Gmail</option>
                  <option value="outlook">Outlook / Microsoft 365</option>
                  <option value="smtp">Custom SMTP</option>
                </Select>
              </Field>
              <Field label="Your name" htmlFor="fromName">
                <Input id="fromName" name="fromName" defaultValue={s.fromName} />
              </Field>
              <Field label="Email address" htmlFor="fromEmail">
                <Input id="fromEmail" name="fromEmail" type="email" defaultValue={s.fromEmail} required />
              </Field>
            </div>
            <Field
              label="App password"
              htmlFor="password"
              hint={
                s.passwordEnc
                  ? "Saved (encrypted). Leave blank to keep it."
                  : "Gmail: turn on 2-Step Verification, then Google Account → Security → App passwords → create one for “Mail”. Paste the 16 characters here. Your normal password won't work."
              }
            >
              <Input id="password" name="password" type="password" autoComplete="new-password" placeholder={s.passwordEnc ? "••••••••••••••••" : ""} />
            </Field>
            <Expandable summary="Custom SMTP / IMAP servers (only for Custom SMTP)">
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label="SMTP host" htmlFor="smtpHost">
                  <Input id="smtpHost" name="smtpHost" defaultValue={s.smtpHost} />
                </Field>
                <Field label="SMTP port" htmlFor="smtpPort">
                  <Input id="smtpPort" name="smtpPort" type="number" defaultValue={s.smtpPort} />
                </Field>
                <Field label="IMAP host" htmlFor="imapHost">
                  <Input id="imapHost" name="imapHost" defaultValue={s.imapHost} />
                </Field>
                <Field label="IMAP port" htmlFor="imapPort">
                  <Input id="imapPort" name="imapPort" type="number" defaultValue={s.imapPort} />
                </Field>
              </div>
              <label className="mt-2 flex items-center gap-2 text-xs text-muted">
                <Checkbox name="smtpSecure" defaultChecked={s.smtpSecure} /> SMTP uses TLS from the start (port 465)
              </label>
            </Expandable>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <Field label="Daily cap" htmlFor="dailyCap" hint="Keep it under ~40 for a personal account.">
                <Input id="dailyCap" name="dailyCap" type="number" min={1} max={200} defaultValue={s.dailyCap} />
              </Field>
              <Field label="Window start" htmlFor="ws" hint="Hour, server time">
                <Input id="ws" name="sendWindowStartHour" type="number" min={0} max={23} defaultValue={s.sendWindowStartHour} />
              </Field>
              <Field label="Window end" htmlFor="we">
                <Input id="we" name="sendWindowEndHour" type="number" min={1} max={24} defaultValue={s.sendWindowEndHour} />
              </Field>
              <Field label="Gap (min)" htmlFor="gap">
                <Input id="gap" name="minGapMinutes" type="number" min={0} defaultValue={s.minGapMinutes} />
              </Field>
              <Field label="Follow up after (days)" htmlFor="fud">
                <Input id="fud" name="followUpAfterDays" type="number" min={1} defaultValue={s.followUpAfterDays} />
              </Field>
              <Field label="Max follow-ups" htmlFor="mfu">
                <Input id="mfu" name="maxFollowUps" type="number" min={0} max={3} defaultValue={s.maxFollowUps} />
              </Field>
            </div>
            <Field label="Subject template" htmlFor="subjectTemplate">
              <Input id="subjectTemplate" name="subjectTemplate" defaultValue={s.subjectTemplate} />
            </Field>
            <Field label="Email template" htmlFor="bodyTemplate" hint="Used when AI is off or its draft fails validation.">
              <Textarea id="bodyTemplate" name="bodyTemplate" rows={9} defaultValue={s.bodyTemplate} />
            </Field>
            <Field label="Follow-up template" htmlFor="followUpTemplate" hint="Follow-ups never use AI.">
              <Textarea id="followUpTemplate" name="followUpTemplate" rows={5} defaultValue={s.followUpTemplate} />
            </Field>
            <Field label="Signature" htmlFor="signature">
              <Textarea id="signature" name="signature" rows={3} defaultValue={s.signature} className="min-h-0" />
            </Field>
            <SubmitButton>Save mailbox</SubmitButton>
          </ActionForm>
        </CardBody>
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader title="Template variables" />
          <CardBody className="space-y-1 text-xs text-muted">
            {["firstName", "fullName", "role", "company", "pitch", "links"].map((v) => (
              <div key={v}>
                <Kbd>{`{{${v}}}`}</Kbd>
              </div>
            ))}
            <p className="pt-2">pitch comes from your profile headline. firstName falls back to “there”.</p>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Test" description="Sends one real email to your own address." />
          <CardBody>
            <ActionForm action={sendTest}>
              <SubmitButton variant="secondary" disabled={!s.passwordEnc} pendingLabel="Sending…">
                Send test email
              </SubmitButton>
            </ActionForm>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

async function Suppressions({ userId }: { userId: number }) {
  const rows = await db.select().from(schema.suppressions).where(eq(schema.suppressions.userId, userId)).orderBy(desc(schema.suppressions.createdAt));
  return (
    <Card>
      <CardHeader title="Do not contact" description="Addresses and whole domains Jobingo will never email. Bounces are added automatically." />
      <CardBody className="space-y-3">
        <ActionForm action={addSuppression} resetOnSuccess className="flex max-w-md gap-2">
          <Input name="value" placeholder="person@company.com or company.com" aria-label="Email or domain" required />
          <SubmitButton>Add</SubmitButton>
        </ActionForm>
        {rows.length ? (
          <ul className="divide-y divide-border text-[13px]">
            {rows.map((r) => (
              <li key={r.value} className="flex items-center justify-between py-1.5">
                <span>
                  {r.value} <span className="text-2xs text-subtle">{r.reason}</span>
                </span>
                <ActionForm action={removeSuppression}>
                  <input type="hidden" name="value" value={r.value} />
                  <SubmitButton variant="ghost" size="xs">
                    Remove
                  </SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted">Nobody on the list.</p>
        )}
      </CardBody>
    </Card>
  );
}
