import type { Metadata } from "next";
import Link from "next/link";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { Briefcase, CheckCircle2, Circle, Mail, Sparkles, Star } from "lucide-react";
import { db, schema } from "@/db";
import { env } from "@/lib/env";
import { requireUserId } from "@/lib/current-user";
import { getSetting } from "@/lib/settings";
import { tokensToday } from "@/lib/ai";
import { formatNumber } from "@/components/format";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState, PageHeader, StatCard, TableWrap } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/status-pill";

export const metadata: Metadata = { title: "Overview" };

const count = sql<number>`count(*)::int`;

export default async function OverviewPage() {
  const userId = await requireUserId();
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const score = sql<number>`coalesce(${schema.userJobs.aiScore}, ${schema.userJobs.score})`;

  const [byStatus, emailStats, tokens, ai, email, [keys], [cvs], [searches], [tokensExt], top] = await Promise.all([
    db.select({ status: schema.userJobs.status, n: count }).from(schema.userJobs).where(eq(schema.userJobs.userId, userId)).groupBy(schema.userJobs.status),
    db
      .select({
        sentToday: sql<number>`count(*) filter (where ${schema.emails.sentAt} >= ${today.toISOString()} and ${schema.emails.status} in ('sent','replied'))::int`,
        sent: sql<number>`count(*) filter (where ${schema.emails.status} in ('sent','replied'))::int`,
        replied: sql<number>`count(*) filter (where ${schema.emails.status} = 'replied')::int`,
      })
      .from(schema.emails)
      .where(and(eq(schema.emails.userId, userId), eq(schema.emails.dryRun, false))),
    tokensToday(userId),
    getSetting(userId, "ai"),
    getSetting(userId, "email"),
    db.select({ n: count }).from(schema.aiKeys).where(eq(schema.aiKeys.userId, userId)),
    db.select({ n: count }).from(schema.cvs).where(eq(schema.cvs.userId, userId)),
    db.select({ n: count }).from(schema.searches).where(eq(schema.searches.userId, userId)),
    db.select({ n: count }).from(schema.apiTokens).where(eq(schema.apiTokens.userId, userId)),
    db
      .select({ id: schema.jobs.id, title: schema.jobs.title, company: schema.jobs.company, location: schema.jobs.location, status: schema.userJobs.status, score })
      .from(schema.userJobs)
      .innerJoin(schema.jobs, eq(schema.jobs.id, schema.userJobs.jobId))
      .where(and(eq(schema.userJobs.userId, userId), inArray(schema.userJobs.status, ["new", "saved"]), eq(schema.jobs.closed, false)))
      .orderBy(desc(score), desc(schema.userJobs.createdAt))
      .limit(10),
  ]);
  const s = Object.fromEntries(byStatus.map((r) => [r.status, r.n])) as Record<string, number>;
  const e = emailStats[0] ?? { sentToday: 0, sent: 0, replied: 0 };

  const steps = [
    { done: cvs.n > 0, label: "Upload your CV", href: cvs.n || searches.n ? "/profile" : "/welcome" },
    { done: searches.n > 0, label: "Create a job search", href: cvs.n && !searches.n ? "/welcome" : "/searches" },
    { done: tokensExt.n > 0, label: "Install the Jobingo extension: far more job boards, and it fills application forms for you", href: "/extension" },
    ...(env.COLD_EMAIL ? [{ done: !!email.passwordEnc, label: "Connect your mailbox for cold email", href: "/outreach" }] : []),
    { done: keys.n > 0, label: "Add an AI key (optional: AI scoring of your best matches and written answers)", href: "/keys" },
  ];

  return (
    <>
      <PageHeader title="Overview" description="Your pipeline at a glance." />
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard label="New matches" value={formatNumber(s.new ?? 0)} sub={`${formatNumber(s.saved ?? 0)} saved`} icon={<Briefcase />} tone="sky" />
          <StatCard label="Applied" value={formatNumber((s.applied ?? 0) + (s.interview ?? 0) + (s.offer ?? 0) + (s.rejected ?? 0))} sub={`${formatNumber(s.rejected ?? 0)} rejected`} icon={<Star />} tone="indigo" />
          <StatCard label="Interviews / offers" value={`${formatNumber(s.interview ?? 0)} / ${formatNumber(s.offer ?? 0)}`} icon={<Star />} tone="green" />
          {env.COLD_EMAIL ? <StatCard label="Cold emails" value={formatNumber(e.sent)} sub={`${formatNumber(e.sentToday)} today · ${formatNumber(e.replied)} replies`} icon={<Mail />} tone="violet" /> : <StatCard label="Jobs tracked" value={formatNumber(Object.values(s).reduce((a, b) => a + (b ?? 0), 0))} sub="across every status" icon={<Briefcase />} tone="violet" />}
        </div>
        <StatCard
          label="AI tokens today"
          value={`${formatNumber(tokens)}${ai.dailyTokenBudget ? ` / ${formatNumber(ai.dailyTokenBudget)}` : ""}`}
          sub={ai.dailyTokenBudget ? `${Math.min(100, Math.round((tokens / ai.dailyTokenBudget) * 100))}% of daily budget` : "No daily cap"}
          icon={<Sparkles />}
          tone="amber"
        />

        {steps.some((x) => !x.done) ? (
          <Card>
            <CardHeader title="Getting started" />
            <ul className="divide-y divide-border">
              {steps.map((x) => (
                <li key={x.label} className="flex items-center gap-2 px-4 py-2 text-[13px]">
                  {x.done ? <CheckCircle2 className="size-4 text-tone-green" aria-label="done" /> : <Circle className="size-4 text-subtle" aria-label="to do" />}
                  {x.done || !x.href ? (
                    <span className={x.done ? "text-muted line-through" : undefined}>{x.label}</span>
                  ) : (
                    <Link href={x.href} className="hover:underline">
                      {x.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <Card>
          <CardHeader title="Top matches" description="Best-fitting jobs you haven't acted on yet" />
          {top.length === 0 ? (
            <EmptyState icon={<Briefcase />} title="No matches yet" description="Create a search and run discovery to fill this up." />
          ) : (
            <TableWrap>
              <table className="w-full text-[13px]">
                <tbody className="divide-y divide-border">
                  {top.map((j) => (
                    <tr key={j.id}>
                      <td className="num w-12 px-4 py-2 font-semibold">{j.score}</td>
                      <td className="px-4 py-2">
                        <Link href={`/jobs/${j.id}`} className="font-medium hover:underline">
                          {j.title}
                        </Link>
                        <div className="text-xs text-muted">
                          {j.company}
                          {j.location ? ` · ${j.location}` : ""}
                        </div>
                      </td>
                      <td className="px-4 py-2 text-right">
                        <StatusPill status={j.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      </div>
    </>
  );
}
