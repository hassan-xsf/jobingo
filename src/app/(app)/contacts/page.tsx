import Link from "next/link";
import { ExternalLink, Mail, Users } from "lucide-react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { buttonClass } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { EmptyState, Expandable, PageHeader } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/status-pill";
import { requireUserId } from "@/lib/current-user";
import { env } from "@/lib/env";
import { listContacts } from "@/lib/contacts";
import { deleteContactAction, findContactsAction, saveContactAction } from "@/app/actions/contacts";

export const metadata = { title: "Contacts" };

const STATUS_HINT: Record<string, string> = {
  verified: "Mail server confirmed this address exists",
  site: "Published on the company's website",
  pattern: "Built from the company's known email format",
  guess: "Most common format (first.last); not confirmed",
  invalid: "Mail server rejected this address",
  unknown: "Not checked",
};

export default async function ContactsPage() {
  if (!env.COLD_EMAIL) return <PageHeader title="Cold email is coming soon" description="Contacts and cold email are turned off on this server for now." />;
  const userId = await requireUserId();
  const rows = await listContacts(userId);
  const groups = new Map<string, { company: (typeof rows)[number]["company"]; contacts: (typeof rows)[number]["contact"][] }>();
  for (const r of rows) {
    const key = String(r.company?.id ?? "none");
    if (!groups.has(key)) groups.set(key, { company: r.company, contacts: [] });
    groups.get(key)!.contacts.push(r.contact);
  }

  return (
    <>
      <PageHeader
        title="Contacts"
        description="Recruiters and hiring managers found on company sites and public LinkedIn results, with their likely email. Rule-based: no AI tokens used."
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Find contacts" description="Company name or domain. Add the role you want so we also look for the likely hiring manager." />
          <CardBody>
            <ActionForm action={findContactsAction} className="flex flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Company or domain" htmlFor="find-input">
                  <Input id="find-input" name="input" placeholder="stripe.com or Stripe" required />
                </Field>
                <Field label="Role (optional)" htmlFor="find-role">
                  <Input id="find-role" name="role" placeholder="Software Engineer Intern" />
                </Field>
              </div>
              <div>
                <SubmitButton pendingLabel="Searching… (up to a minute)">Find contacts</SubmitButton>
              </div>
            </ActionForm>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Add a contact" description="Someone you already know at a company." />
          <CardBody>
            <ContactForm />
          </CardBody>
        </Card>
      </div>

      <div className="mt-6 flex flex-col gap-4">
        {groups.size === 0 ? (
          <Card>
            <EmptyState icon={<Users />} title="No contacts yet" description="Find contacts for a company above, or save jobs: the contacts job looks up hirers for your best matches every 20 minutes." />
          </Card>
        ) : (
          [...groups.values()].map(({ company, contacts }) => (
            <Card key={company?.id ?? "none"}>
              <CardHeader
                title={company?.name ?? "No company"}
                description={
                  company?.domain ? (
                    <>
                      <a href={`https://${company.domain}`} target="_blank" rel="noreferrer" className="hover:text-fg">
                        {company.domain}
                      </a>
                      {company.emailPattern ? <> · format {company.emailPattern.replace(/[{}]/g, "")}@</> : null}
                      {company.mxOk === false ? <> · no mail server found</> : null}
                    </>
                  ) : undefined
                }
              />
              <ul className="divide-y divide-border">
                {contacts.map((c) => (
                  <li key={c.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-[13px]">
                        <span className="font-medium text-fg">{c.name}</span>
                        {c.title ? <span className="text-muted">{c.title}</span> : null}
                        {c.linkedinUrl ? (
                          <a href={c.linkedinUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
                            LinkedIn <ExternalLink className="size-3" aria-hidden />
                          </a>
                        ) : null}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                        {c.email ? <span className="font-mono text-muted">{c.email}</span> : <span className="text-subtle">No email</span>}
                        <span title={STATUS_HINT[c.emailStatus]}>
                          <StatusPill status={c.emailStatus} />
                        </span>
                        <span className="text-subtle">via {c.source}</span>
                      </div>
                      <Expandable summary="Edit" className="mt-2 text-xs">
                        <ContactForm contact={{ ...c, company: company?.domain ?? company?.name ?? "" }} />
                      </Expandable>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {c.email && c.emailStatus !== "invalid" ? (
                        <Link href={`/outreach?contact=${c.id}`} className={buttonClass("secondary", "xs")}>
                          <Mail /> Draft email
                        </Link>
                      ) : null}
                      <ActionForm action={deleteContactAction} confirm={`Delete ${c.name}?`}>
                        <input type="hidden" name="id" value={c.id} />
                        <SubmitButton variant="ghost" size="xs">
                          Delete
                        </SubmitButton>
                      </ActionForm>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          ))
        )}
      </div>
    </>
  );
}

function ContactForm({ contact }: { contact?: { id: number; company: string; name: string; title: string; email: string | null; linkedinUrl: string | null } }) {
  const id = contact ? `c${contact.id}` : "new";
  return (
    <ActionForm action={saveContactAction} resetOnSuccess={!contact} className="flex flex-col gap-3">
      {contact ? <input type="hidden" name="id" value={contact.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Company or domain" htmlFor={`${id}-company`}>
          <Input id={`${id}-company`} name="company" defaultValue={contact?.company} required disabled={!!contact} />
          {contact ? <input type="hidden" name="company" value={contact.company || "-"} /> : null}
        </Field>
        <Field label="Name" htmlFor={`${id}-name`}>
          <Input id={`${id}-name`} name="name" defaultValue={contact?.name} required />
        </Field>
        <Field label="Title" htmlFor={`${id}-title`}>
          <Input id={`${id}-title`} name="title" defaultValue={contact?.title} />
        </Field>
        <Field label="Email" htmlFor={`${id}-email`}>
          <Input id={`${id}-email`} name="email" type="email" defaultValue={contact?.email ?? ""} />
        </Field>
        <Field label="LinkedIn URL" htmlFor={`${id}-li`} className="sm:col-span-2">
          <Input id={`${id}-li`} name="linkedinUrl" type="url" defaultValue={contact?.linkedinUrl ?? ""} />
        </Field>
      </div>
      <div>
        <SubmitButton>{contact ? "Save" : "Add contact"}</SubmitButton>
      </div>
    </ActionForm>
  );
}
