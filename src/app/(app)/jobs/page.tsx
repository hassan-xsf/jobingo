import { and, count, desc, eq, sql } from "drizzle-orm";
import Link from "next/link";
import { Briefcase, EyeOff, Undo2 } from "lucide-react";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { JOB_TYPES, jobFilter, STATUSES, type JobParams } from "@/lib/jobs-filter";
import { statusLabel, TRACKED } from "@/lib/statuses";
import { bulkJobStatus } from "@/app/actions/jobs";
import { SOURCES } from "@/lib/sources";
import { Card } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { EmptyState, LinkTabs, PageHeader, TableWrap } from "@/components/ui/misc";
import { Pagination } from "@/components/ui/pagination";
import { RelativeTime } from "@/components/ui/relative-time";
import { STATUS_TONE } from "@/components/tones";
import { ApplyAllButton } from "./apply-all-button";
import { ApplyButton } from "./apply-button";
import { RemoveJobsButton } from "./remove-jobs-button";
import { FiltersToggle, SelectAll, StatusSelect } from "./row-controls";
import { collapseDupes, moreNote } from "@/lib/collapse";
import { StatusPill } from "@/components/ui/status-pill";
import { ScoreBadge } from "./score-badge";

export const metadata = { title: "Jobs" };

const PAGE_SIZE = 50;

export default async function JobsPage({ searchParams }: { searchParams: Promise<JobParams> }) {
  const userId = await requireUserId();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const uj = schema.userJobs;
  const j = schema.jobs;
  const { status, base, statusCond, effective } = jobFilter(userId, sp);

  const [found, [{ total }], tabCounts, searches] = await Promise.all([
    db
      .select({
        jobId: j.id,
        title: j.title,
        company: j.company,
        location: j.location,
        remote: j.remote,
        source: j.source,
        jobType: j.jobType,
        postedAt: j.postedAt,
        firstSeenAt: j.firstSeenAt,
        score: uj.score,
        aiScore: uj.aiScore,
        aiReason: uj.aiReason,
        status: uj.status,
        notes: uj.notes,
        closed: j.closed,
        applyUrl: sql<string>`coalesce(nullif(${j.applyUrl}, ''), ${j.url})`,
      })
      .from(uj)
      .innerJoin(j, eq(j.id, uj.jobId))
      .where(and(...base, statusCond))
      // Score 0 (excluded word, or far off) sinks below everything, even an older AI score.
      .orderBy(sql`${uj.score} = 0`, desc(effective), desc(sql`coalesce(${j.postedAt}, ${j.firstSeenAt})`))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db.select({ total: count() }).from(uj).innerJoin(j, eq(j.id, uj.jobId)).where(and(...base, statusCond)),
    db.select({ status: uj.status, n: count() }).from(uj).innerJoin(j, eq(j.id, uj.jobId)).where(and(...base)).groupBy(uj.status),
    db.select({ id: schema.searches.id, name: schema.searches.name }).from(schema.searches).where(eq(schema.searches.userId, userId)),
  ]);

  const rows = collapseDupes(found);
  const byStatus = new Map(tabCounts.map((t) => [t.status, t.n]));
  const all = tabCounts.reduce((a, t) => a + t.n, 0);
  const keep = { min: sp.min, source: sp.source, search: sp.search, q: sp.q, remote: sp.remote, type: sp.type, days: sp.days, level: sp.level };
  const href = (s: string) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, status: s === "active" ? undefined : s })) if (v) qs.set(k, v);
    return `/jobs${qs.size ? `?${qs}` : ""}`;
  };
  // Small screens get the main tabs only (plus whichever one is open).
  const MOBILE = new Set(["active", "saved", "applied", "interview", "all"]);
  const tabs = [
    { key: "active", label: "Active", href: href("active"), count: all - (byStatus.get("hidden") ?? 0) - (byStatus.get("rejected") ?? 0) },
    { key: "tracked", label: "All applied", href: href("tracked"), count: TRACKED.reduce((a, s) => a + (byStatus.get(s) ?? 0), 0) },
    ...STATUSES.map((s) => ({ key: s, label: statusLabel(s), href: href(s), count: byStatus.get(s) ?? 0, tone: STATUS_TONE[s] })),
    { key: "all", label: "All", href: href("all"), count: all },
  ].map((t) => ({ ...t, className: MOBILE.has(t.key) ? undefined : "hidden sm:flex" }));
  const filtered = Object.values(keep).some(Boolean);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Jobs"
        description="Every job your searches found, best fit first. Score = AI score when available, else the free rule score."
        actions={
          <>
            <ApplyAllButton params={{ ...sp, page: undefined }} />
            <RemoveJobsButton params={{ ...sp, page: undefined, status: status === "active" ? undefined : status }} searches={searches} />
            <Link href="/searches" className={buttonClass("secondary", "sm")}>
              Manage searches
            </Link>
          </>
        }
      />
      <LinkTabs items={tabs} active={status} />
      <FiltersToggle active={filtered}>
        <form className="flex flex-wrap items-end gap-2" action="/jobs">
          {status !== "active" ? <input type="hidden" name="status" value={status} /> : null}
          <Input name="q" placeholder="Title, company, location" defaultValue={sp.q} className="w-56" aria-label="Search text" />
          <Select name="min" defaultValue={sp.min ?? ""} aria-label="Minimum score" className="w-32">
            <option value="">Any score</option>
            {[40, 50, 60, 70, 80].map((n) => (
              <option key={n} value={n}>
                Score ≥ {n}
              </option>
            ))}
          </Select>
          <Select name="source" defaultValue={sp.source ?? ""} aria-label="Source" className="w-40">
            <option value="">All sources</option>
            {SOURCES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Select name="search" defaultValue={sp.search ?? ""} aria-label="Saved search" className="w-44">
            <option value="">All searches</option>
            {searches.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Select name="remote" defaultValue={sp.remote ?? ""} aria-label="Remote" className="w-32">
            <option value="">Remote + on-site</option>
            <option value="remote">Remote only</option>
            <option value="onsite">On-site only</option>
          </Select>
          <Select name="type" defaultValue={sp.type ?? ""} aria-label="Job type" className="w-32">
            <option value="">Any type</option>
            {JOB_TYPES.map((t) => (
              <option key={t} value={t}>
                {t === "fulltime" ? "Full-time" : t === "parttime" ? "Part-time" : t[0].toUpperCase() + t.slice(1)}
              </option>
            ))}
          </Select>
          <Select name="days" defaultValue={sp.days ?? ""} aria-label="Posted within" className="w-32">
            <option value="">Any date</option>
            {[1, 3, 7, 14, 30].map((d) => (
              <option key={d} value={d}>
                Last {d === 1 ? "24h" : `${d} days`}
              </option>
            ))}
          </Select>
          <Select name="level" defaultValue={sp.level ?? ""} aria-label="Seniority" className="w-36">
            <option value="">Any level</option>
            <option value="entry">No senior / lead</option>
            <option value="senior">Senior / lead only</option>
          </Select>
          <button type="submit" className={buttonClass("secondary", "md")}>
            Filter
          </button>
          <Link href={href(status)} className={buttonClass("ghost", "md")}>
            Clear
          </Link>
        </form>
      </FiltersToggle>
      {/* Row checkboxes and hide buttons sit in the table; they join this form through form="bulk". */}
      <form id="bulk" action={bulkJobStatus} className="hidden flex-wrap items-center gap-2 text-xs text-muted sm:flex">
        <span>Ticked jobs:</span>
        {status === "hidden" ? (
          <button type="submit" name="to" value="new" className={buttonClass("secondary", "xs")}>
            <Undo2 /> Restore
          </button>
        ) : (
          <button type="submit" name="to" value="hidden" className={buttonClass("secondary", "xs")} title="Takes them out of the list; Auto apply all skips them. Undo from the Hidden tab.">
            <EyeOff /> Remove ticked
          </button>
        )}
      </form>

      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={<Briefcase />} title="No jobs here" description="Create a search and hit Run now, or loosen the filters." />
        ) : (
          <>
            {/* Small screens: one card per job. */}
            <ul className="divide-y divide-border sm:hidden">
              {rows.map((r) => (
                <li key={r.jobId} className="space-y-2 px-4 py-3">
                  <div className="flex items-start gap-2.5">
                    <ScoreBadge score={r.score} aiScore={r.aiScore} title={r.aiReason ?? undefined} />
                    <div className="min-w-0 flex-1">
                      <Link href={`/jobs/${r.jobId}`} className="text-[13px] font-medium text-fg hover:underline">
                        {r.title}
                      </Link>
                      <div className="text-xs text-muted">
                        {r.company}
                        {r.location ? ` · ${r.location}` : ""}
                        {r.remote && !/remote/i.test(r.location) ? " · remote" : ""}
                        {r.more.length ? <span className="text-subtle"> · {moreNote(r.more)}</span> : null}
                        {r.closed ? <span className="text-tone-red"> · closed</span> : null}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <StatusPill status={r.status} />
                    {r.closed ? null : <ApplyButton jobId={r.jobId} url={r.applyUrl} title={r.title} company={r.company} size="sm" />}
                  </div>
                </li>
              ))}
            </ul>
            <TableWrap className="hidden sm:block">
              <table className="w-full text-[13px]">
                <thead className="border-b border-border text-left text-2xs uppercase tracking-wider text-subtle">
                  <tr>
                    <th className="w-8 py-2 pl-4">
                      <SelectAll />
                    </th>
                    <th className="px-2 py-2 font-medium">Score</th>
                    <th className="px-2 py-2 font-medium">Job</th>
                    <th className="px-2 py-2 font-medium">Location</th>
                    <th className="px-2 py-2 font-medium">Source</th>
                    <th className="px-2 py-2 font-medium">Posted</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((r) => (
                    <tr key={r.jobId} className="hover:bg-surface-2">
                      <td className="py-2 pl-4">
                        <Checkbox form="bulk" name="jobId" value={r.jobId} aria-label={`Select ${r.title}`} />
                      </td>
                      <td className="px-2 py-2">
                        <ScoreBadge score={r.score} aiScore={r.aiScore} title={r.aiReason ?? undefined} />
                      </td>
                      <td className="max-w-md px-2 py-2">
                        <Link href={`/jobs/${r.jobId}`} className="font-medium text-fg hover:underline">
                          {r.title}
                        </Link>
                        <div className="text-xs text-muted">
                          {r.company}
                          {r.jobType !== "unknown" ? ` · ${r.jobType}` : ""}
                          {r.closed ? <span className="text-tone-red"> · closed</span> : null}
                        </div>
                        {r.status === "attention" && r.notes ? <div className="mt-0.5 whitespace-pre-line text-xs text-tone-amber">{r.notes}</div> : null}
                      </td>
                      <td className="px-2 py-2 text-xs text-muted">
                        {r.location || "—"}
                        {r.remote && !/remote/i.test(r.location) ? " · remote" : ""}
                        {r.more.length ? (
                          <div className="text-subtle" title={r.more.filter(Boolean).join(", ") || "Also posted on another board"}>
                            {moreNote(r.more)}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-2 py-2 text-xs text-muted">{r.source}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-xs text-muted">
                        <RelativeTime value={r.postedAt ?? r.firstSeenAt} />
                      </td>
                      <td className="px-4 py-2">
                        <StatusSelect jobId={r.jobId} status={r.status} />
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex items-center justify-end gap-1">
                          {r.closed ? null : <ApplyButton jobId={r.jobId} url={r.applyUrl} title={r.title} company={r.company} />}
                          <button
                            type="submit"
                            form="bulk"
                            name="one"
                            value={`${r.jobId}:${r.status === "hidden" ? "new" : "hidden"}`}
                            className={r.status === "hidden" ? buttonClass("secondary", "xs") : `${buttonClass("secondary", "xs")} text-tone-red hover:bg-tone-red/10 hover:text-tone-red`}
                            title={r.status === "hidden" ? "Put this job back in the list" : "Take this job out of the list; Auto apply all skips it and searches won't add it back. Undo from the Hidden tab."}
                            aria-label={r.status === "hidden" ? `Restore ${r.title}` : `Remove ${r.title}`}
                          >
                            {r.status === "hidden" ? <Undo2 /> : <EyeOff />}
                            {r.status === "hidden" ? "Restore" : "Remove"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} basePath="/jobs" params={{ ...keep, status: status === "active" ? undefined : status }} />
          </>
        )}
      </Card>
    </div>
  );
}
