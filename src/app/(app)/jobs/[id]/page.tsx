import { and, desc, eq, ilike, or } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { env } from "@/lib/env";
import { resolveTarget } from "@/lib/apply/auto";
import { ruleScore } from "@/lib/scoring/rules";
import { buttonClass } from "@/components/ui/button";
import { Card, CardBody, CardHeader, DefRow } from "@/components/ui/card";
import { EmptyState, PageHeader, Pre } from "@/components/ui/misc";
import { RelativeTime } from "@/components/ui/relative-time";
import { DryRunBadge, StatusPill } from "@/components/ui/status-pill";
import { ApplyButton } from "../apply-button";
import { ScoreBadge } from "../score-badge";
import { JobActions, JobCvPicker, JobNotes, JobStatusButtons } from "./job-actions";

export const metadata = { title: "Job" };

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId();
  const jobId = Number((await params).id);
  if (!Number.isInteger(jobId) || jobId <= 0) notFound();

  const [row] = await db
    .select({ job: schema.jobs, uj: schema.userJobs })
    .from(schema.userJobs)
    .innerJoin(schema.jobs, eq(schema.jobs.id, schema.userJobs.jobId))
    .where(and(eq(schema.userJobs.userId, userId), eq(schema.userJobs.jobId, jobId)));
  if (!row) notFound();
  const { job, uj } = row;

  const [search] = uj.searchId ? await db.select().from(schema.searches).where(and(eq(schema.searches.id, uj.searchId), eq(schema.searches.userId, userId))) : [];
  const [profile] = await db.select({ skills: schema.profiles.skills, facts: schema.profiles.facts }).from(schema.profiles).where(eq(schema.profiles.userId, userId));
  const cvList = await db
    .select({ id: schema.cvs.id, label: schema.cvs.label, keywords: schema.cvs.keywords, targetRoles: schema.cvs.targetRoles, isDefault: schema.cvs.isDefault })
    .from(schema.cvs)
    .where(eq(schema.cvs.userId, userId));
  const { reasons } = ruleScore(job, {
    profileSkills: profile?.skills ?? [],
    cvKeywords: [...new Set(cvList.flatMap((c) => c.keywords))],
    titleTerms: cvList.flatMap((c) => c.targetRoles.split(",").map((s) => s.trim()).filter(Boolean)),
    search: search ?? { keywords: "", location: "", remoteOnly: false, jobType: "any", excludeKeywords: "" },
    userYears: parseFloat(profile?.facts.yearsExperience ?? ""),
  });

  const companyMatch = job.companyDomain ? or(eq(schema.companies.domain, job.companyDomain), ilike(schema.companies.name, job.company)) : ilike(schema.companies.name, job.company);
  const [contactRows, emailRows] = await Promise.all([
    db
      .select({ c: schema.contacts })
      .from(schema.contacts)
      .innerJoin(schema.companies, eq(schema.companies.id, schema.contacts.companyId))
      .where(and(eq(schema.contacts.userId, userId), companyMatch))
      .orderBy(desc(schema.contacts.createdAt))
      .limit(30),
    db.select().from(schema.emails).where(and(eq(schema.emails.userId, userId), eq(schema.emails.jobId, jobId))).orderBy(desc(schema.emails.createdAt)),
  ]);
  const contacts = contactRows.map((r) => r.c);
  const applyUrl = job.applyUrl || job.url;

  return (
    <div className="space-y-5">
      <PageHeader
        title={job.title}
        description={
          <>
            {job.company} · {job.location || "location n/a"}
            {job.remote ? " · remote" : ""} · {job.source}
          </>
        }
        meta={<StatusPill status={uj.status} />}
        actions={
          <>
            <ApplyButton jobId={jobId} url={applyUrl} title={job.title} company={job.company} variant="primary" size="sm" />
            {job.url !== applyUrl ? (
              <a href={job.url} target="_blank" rel="noreferrer" className={buttonClass("secondary", "sm")}>
                Posting
              </a>
            ) : null}
          </>
        }
      />

      <JobStatusButtons jobId={jobId} status={uj.status} />

      <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="Description" />
            <CardBody>{job.description ? <Pre className="max-h-[36rem] font-sans text-[13px] text-fg">{job.description}</Pre> : <p className="text-xs text-muted">This source only lists the title. Open the posting for details.</p>}</CardBody>
          </Card>

          {env.COLD_EMAIL ? (
            <>
              <Card>
                <CardHeader title={`Contacts at ${job.company} (${contacts.length})`} description="People found for cold email. Drafting uses the best one unless you pick another." />
                {contacts.length ? (
                  <ul className="divide-y divide-border">
                    {contacts.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[13px]">
                        <div className="min-w-0">
                          <span className="font-medium">{c.name || "(no name)"}</span> <span className="text-xs text-muted">{c.title}</span>
                          <div className="text-xs text-muted">
                            {c.email ?? "no email"} {c.email ? <StatusPill status={c.emailStatus} /> : null}
                            {c.linkedinUrl ? (
                              <a href={c.linkedinUrl} target="_blank" rel="noreferrer" className="ml-2 text-accent hover:underline">
                                LinkedIn
                              </a>
                            ) : null}
                          </div>
                        </div>
                        {c.email ? <JobActions jobId={jobId} only="email" contactId={c.id} label="Draft email to them" /> : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState title="No contacts yet" description="Find contacts searches the web and the company site for recruiters and hiring managers." />
                )}
              </Card>

              <Card>
                <CardHeader title={`Emails for this job (${emailRows.length})`} actions={<Link href="/outreach" className="text-xs text-accent hover:underline">Cold email →</Link>} />
                {emailRows.length ? (
                  <ul className="divide-y divide-border">
                    {emailRows.map((e) => (
                      <li key={e.id} className="flex flex-wrap items-center gap-2 px-4 py-2 text-[13px]">
                        <StatusPill status={e.status} />
                        {e.dryRun ? <DryRunBadge /> : null}
                        <span className="min-w-0 flex-1 truncate">
                          {e.subject} <span className="text-xs text-muted">→ {e.toEmail}</span>
                        </span>
                        <RelativeTime value={e.sentAt ?? e.createdAt} className="text-xs text-muted" />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState title="No emails yet" />
                )}
              </Card>
            </>
          ) : null}
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Fit" />
            <CardBody>
              <dl>
                <DefRow label="Score">
                  <ScoreBadge score={uj.score} aiScore={uj.aiScore} />
                </DefRow>
                <DefRow label="Rule score">{uj.score}</DefRow>
                {uj.aiScore !== null ? <DefRow label="AI">{uj.aiReason ?? uj.aiScore}</DefRow> : null}
                <DefRow label="Why">{reasons.length ? reasons.join(" · ") : "—"}</DefRow>
                <DefRow label="Type">{job.jobType}</DefRow>
                {job.salary ? <DefRow label="Salary">{job.salary}</DefRow> : null}
                <DefRow label="Posted">
                  <RelativeTime value={job.postedAt ?? job.firstSeenAt} />
                </DefRow>
                {job.ats ? <DefRow label="ATS">{job.ats}</DefRow> : null}
                {search ? (
                  <DefRow label="Search">
                    <Link href={`/jobs?search=${search.id}`} className="text-accent hover:underline">
                      {search.name}
                    </Link>
                  </DefRow>
                ) : null}
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="CV for this job" description="Picked automatically from your CVs by keyword match." />
            <CardBody>
              {cvList.length ? (
                <JobCvPicker jobId={jobId} cvId={uj.cvId} cvs={cvList.map((c) => ({ id: c.id, label: c.label }))} />
              ) : (
                <p className="text-xs text-muted">
                  No CVs yet. <Link href="/profile" className="text-accent hover:underline">Upload one</Link>.
                </p>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Actions" />
            <CardBody className="space-y-3">
              <JobActions jobId={jobId} coldEmail={env.COLD_EMAIL} autoApply={!!resolveTarget(job)} />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Notes" />
            <CardBody>
              <JobNotes jobId={jobId} notes={uj.notes} />
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
