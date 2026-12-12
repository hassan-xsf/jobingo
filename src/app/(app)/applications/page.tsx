import { and, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { Send } from "lucide-react";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { getSetting } from "@/lib/settings";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { EmptyState, LinkTabs, PageHeader, StatCard, TableWrap } from "@/components/ui/misc";
import { Pagination } from "@/components/ui/pagination";
import { RelativeTime } from "@/components/ui/relative-time";
import { DryRunBadge, StatusPill } from "@/components/ui/status-pill";
import { formatPercent, humanize } from "@/components/format";
import { logManualApplication } from "@/app/actions/applications";
import { ApplicationDetail } from "./detail";

export const metadata = { title: "Applications" };

const METHODS = ["auto", "extension", "manual"] as const;
const PAGE_SIZE = 50;

export default async function ApplicationsPage({ searchParams }: { searchParams: Promise<{ method?: string; page?: string }> }) {
  const userId = await requireUserId();
  const sp = await searchParams;
  const method = METHODS.includes(sp.method as (typeof METHODS)[number]) ? sp.method! : "all";
  const page = Math.max(1, Number(sp.page) || 1);
  const a = schema.applications;
  const where: SQL[] = [eq(a.userId, userId)];
  if (method !== "all") where.push(eq(a.method, method));

  const [funnelRows, byMethod, rows, [{ total }], apply, [{ needsYou }]] = await Promise.all([
    db
      .select({ status: schema.userJobs.status, n: count() })
      .from(schema.userJobs)
      .where(and(eq(schema.userJobs.userId, userId), inArray(schema.userJobs.status, ["applied", "responded", "interview", "offer", "accepted", "rejected"])))
      .groupBy(schema.userJobs.status),
    db.select({ method: a.method, status: a.status, n: count() }).from(a).where(eq(a.userId, userId)).groupBy(a.method, a.status),
    db
      .select({
        id: a.id,
        jobId: a.jobId,
        method: a.method,
        status: a.status,
        url: a.url,
        error: a.error,
        dryRun: a.dryRun,
        screenshot: a.screenshot,
        fields: a.fields,
        createdAt: a.createdAt,
        title: schema.jobs.title,
        company: schema.jobs.company,
      })
      .from(a)
      .leftJoin(schema.jobs, eq(schema.jobs.id, a.jobId))
      .where(and(...where))
      .orderBy(desc(a.createdAt), desc(a.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db.select({ total: count() }).from(a).where(and(...where)),
    getSetting(userId, "apply"),
    // Skipped or failed attempts, minus jobs applied to since (by any method).
    db
      .select({ needsYou: count() })
      .from(a)
      .where(
        and(
          eq(a.userId, userId),
          inArray(a.status, ["skipped", "failed"]),
          sql`(${a.jobId} is null or not exists (select 1 from ${schema.applications} s where s."userId" = ${userId} and s."jobId" = ${a.jobId} and s.status = 'submitted' and not s."dryRun"))`,
        ),
      ),
  ]);

  const f = Object.fromEntries(funnelRows.map((r) => [r.status, r.n])) as Record<string, number>;
  // Every job that reached interview/offer was applied to first.
  const applied = Object.values(f).reduce((a, n) => a + n, 0);
  const interviews = (f.interview ?? 0) + (f.offer ?? 0) + (f.accepted ?? 0);
  const offers = (f.offer ?? 0) + (f.accepted ?? 0);
  const methodCount = (m: string) => byMethod.filter((r) => r.method === m).reduce((s, r) => s + r.n, 0);
  const tabs = [
    { key: "all", label: "All", href: "/applications", count: byMethod.reduce((s, r) => s + r.n, 0) },
    ...METHODS.map((m) => ({ key: m, label: humanize(m), href: `/applications?method=${m}`, count: methodCount(m) })),
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Applications"
        description="Every application: filled by the extension, sent by auto-apply, or logged by hand. Move a job to Interview or Offer on the Jobs page to grow the funnel."
        meta={
          <span className="text-2xs text-subtle">
            Auto-apply {apply.autoApplyEnabled ? `on · ≥${apply.minScore} fit · ${apply.dailyCap}/day` : "off (Settings)"}
          </span>
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Applied" value={applied} sub={`${methodCount("auto")} auto · ${methodCount("extension")} extension · ${methodCount("manual")} manual`} />
        <StatCard label="Interviews" value={interviews} sub={`${formatPercent(interviews, applied)} of applied`} tone="violet" />
        <StatCard label="Offers" value={offers} sub={`${formatPercent(offers, interviews)} of interviews`} tone="green" />
        <StatCard
          label="Needs you"
          value={needsYou}
          sub="skipped or failed: finish via the extension"
          tone="amber"
        />
      </div>

      <Card>
        <CardHeader title="I applied somewhere else" description="Log an application you sent by hand so it counts in your funnel." />
        <CardBody>
          <ActionForm action={logManualApplication} resetOnSuccess className="flex flex-wrap items-end gap-2">
            <Input name="url" type="url" required placeholder="Job URL" aria-label="Job URL" className="min-w-0 flex-[2_1_16rem]" />
            <Input name="title" required placeholder="Job title" aria-label="Job title" className="min-w-0 flex-[1_1_10rem]" />
            <Input name="company" required placeholder="Company" aria-label="Company" className="min-w-0 flex-[1_1_10rem]" />
            <SubmitButton size="md">Log application</SubmitButton>
          </ActionForm>
        </CardBody>
      </Card>

      <LinkTabs items={tabs} active={method} />
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={<Send />} title="No applications yet" description="Use the extension on an application form, run auto-apply from a job, or log one above." />
        ) : (
          <>
            <TableWrap>
              <table className="w-full text-[13px]">
                <thead className="border-b border-border text-left text-2xs uppercase tracking-wider text-subtle">
                  <tr>
                    <th className="px-4 py-2 font-medium">Job</th>
                    <th className="px-2 py-2 font-medium">Method</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-2 py-2 font-medium">When</th>
                    <th className="px-2 py-2 font-medium">Note</th>
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((r) => {
                    const title = r.title ? `${r.title} · ${r.company}` : (r.url ?? "Application");
                    return (
                      <tr key={r.id} className="align-top hover:bg-surface-2">
                        <td className="max-w-[22rem] px-4 py-2">
                          {r.url ? (
                            <a href={r.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">
                              {r.title ?? r.url}
                            </a>
                          ) : (
                            <span className="font-medium">{r.title ?? "Unknown job"}</span>
                          )}
                          {r.company ? <div className="text-xs text-muted">{r.company}</div> : null}
                        </td>
                        <td className="px-2 py-2 text-muted">{humanize(r.method)}</td>
                        <td className="px-2 py-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusPill status={r.status} />
                            {r.dryRun ? <DryRunBadge /> : null}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-muted">
                          <RelativeTime value={r.createdAt} />
                        </td>
                        <td className="max-w-[22rem] px-2 py-2 text-xs text-tone-red">{r.error ? <span className="line-clamp-2">{r.error}</span> : null}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right">
                          <ApplicationDetail id={r.id} jobId={r.jobId} status={r.status} title={title} error={r.error} url={r.url} hasScreenshot={!!r.screenshot} fields={r.fields} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} basePath="/applications" params={{ method: method === "all" ? undefined : method }} />
          </>
        )}
      </Card>
    </div>
  );
}
