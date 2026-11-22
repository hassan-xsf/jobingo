import type { Metadata } from "next";
import { desc, eq, isNull, or } from "drizzle-orm";
import { Workflow } from "lucide-react";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { JOBS } from "@/lib/pipeline/registry";
import { formatDuration, formatNumber } from "@/components/format";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState, Expandable, PageHeader, TableWrap } from "@/components/ui/misc";
import { RelativeTime } from "@/components/ui/relative-time";
import { StatusPill } from "@/components/ui/status-pill";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { runNow } from "@/app/actions/runs";

export const metadata: Metadata = { title: "Runs" };

export default async function RunsPage() {
  const userId = await requireUserId();
  // Your own manual runs plus system (scheduled) runs, which cover every user.
  const runs = await db
    .select()
    .from(schema.jobRuns)
    .where(or(eq(schema.jobRuns.userId, userId), isNull(schema.jobRuns.userId)))
    .orderBy(desc(schema.jobRuns.startedAt))
    .limit(100);
  const last = new Map<string, (typeof runs)[number]>();
  for (const r of runs) if (!last.has(r.job)) last.set(r.job, r);

  return (
    <>
      <PageHeader title="Runs" description="Background jobs (the worker runs them on schedule) and their history. Run now runs a job for your account only." />
      <div className="grid grid-cols-1 gap-4">
        {JOBS.length === 0 ? (
          <Card>
            <EmptyState icon={<Workflow />} title="No jobs registered yet" description="Jobs appear here once modules register them in src/lib/pipeline/registry.ts." />
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {JOBS.map((j) => {
              const r = last.get(j.id);
              return (
                <Card key={j.id} className="flex flex-col gap-2 px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold">{j.title}</span>
                    {r ? <StatusPill status={r.status} /> : null}
                  </div>
                  <p className="font-mono text-2xs text-subtle">
                    {j.id} · {j.schedule}
                  </p>
                  <p className="text-xs text-muted">
                    Last run: {r ? <RelativeTime value={r.startedAt} /> : "never"}
                  </p>
                  <ActionForm action={runNow} className="flex flex-col gap-2">
                    <input type="hidden" name="job" value={j.id} />
                    <SubmitButton size="xs" variant="secondary" pendingLabel="Running">
                      Run now
                    </SubmitButton>
                  </ActionForm>
                </Card>
              );
            })}
          </div>
        )}

        <Card>
          <CardHeader title="History" description="Last 100 runs" />
          {runs.length === 0 ? (
            <EmptyState title="No runs yet" />
          ) : (
            <TableWrap>
              <table className="w-full text-[13px]">
                <thead className="text-left text-2xs uppercase tracking-wider text-subtle">
                  <tr className="border-b border-border">
                    <th className="px-4 py-2 font-medium">Job</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Started</th>
                    <th className="px-4 py-2 text-right font-medium">Processed / ok / failed</th>
                    <th className="px-4 py-2 text-right font-medium">Duration</th>
                    <th className="px-4 py-2 font-medium">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {runs.map((r) => (
                    <tr key={r.id} className="align-top">
                      <td className="px-4 py-2 font-mono text-xs">{r.job}</td>
                      <td className="px-4 py-2">
                        <StatusPill status={r.status} />
                      </td>
                      <td className="px-4 py-2 text-muted">
                        <RelativeTime value={r.startedAt} />
                      </td>
                      <td className="num px-4 py-2 text-right">
                        {formatNumber(r.processed)} / {formatNumber(r.succeeded)} / {formatNumber(r.failed)}
                      </td>
                      <td className="num px-4 py-2 text-right text-muted">{formatDuration(r.startedAt, r.finishedAt)}</td>
                      <td className="max-w-md px-4 py-2 text-xs text-muted">
                        {r.message ? (
                          r.message.length > 80 ? (
                            <Expandable summary={r.message.slice(0, 80)}>
                              <p className="whitespace-pre-wrap break-words">{r.message}</p>
                            </Expandable>
                          ) : (
                            r.message
                          )
                        ) : null}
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
