import { and, count, desc, eq, gte, ilike, or, sql, type SQL } from "drizzle-orm";
import Link from "next/link";
import { Briefcase } from "lucide-react";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { SOURCES } from "@/lib/sources";
import { Card } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { EmptyState, LinkTabs, PageHeader, TableWrap } from "@/components/ui/misc";
import { Pagination } from "@/components/ui/pagination";
import { RelativeTime } from "@/components/ui/relative-time";
import { StatusPill } from "@/components/ui/status-pill";
import { STATUS_TONE } from "@/components/tones";
import { ApplyButton } from "./apply-button";
import { ScoreBadge } from "./score-badge";

export const metadata = { title: "Jobs" };

const STATUSES = ["new", "saved", "applying", "applied", "interview", "offer", "rejected", "hidden"] as const;
const PAGE_SIZE = 50;

type Params = { status?: string; min?: string; source?: string; search?: string; q?: string; page?: string };

export default async function JobsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const userId = await requireUserId();
  const sp = await searchParams;
  const status = STATUSES.includes(sp.status as (typeof STATUSES)[number]) ? sp.status! : sp.status === "all" ? "all" : "active";
  const min = Math.max(0, Math.min(100, Number(sp.min) || 0));
  const page = Math.max(1, Number(sp.page) || 1);
  const uj = schema.userJobs;
  const j = schema.jobs;
  const effective = sql<number>`coalesce(${uj.aiScore}, ${uj.score})`;

  const base: SQL[] = [eq(uj.userId, userId)];
  if (min) base.push(gte(effective, min));
  if (sp.source) base.push(eq(j.source, sp.source));
  if (Number(sp.search)) base.push(eq(uj.searchId, Number(sp.search)));
  if (sp.q?.trim()) {
    const like = `%${sp.q.trim().replace(/[%_]/g, "\\$&")}%`;
    base.push(or(ilike(j.title, like), ilike(j.company, like), ilike(j.location, like))!);
  }
  const statusCond = status === "all" ? undefined : status === "active" ? sql`${uj.status} not in ('hidden','rejected')` : eq(uj.status, status);

  const [rows, [{ total }], tabCounts, searches] = await Promise.all([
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
        closed: j.closed,
        applyUrl: sql<string>`coalesce(nullif(${j.applyUrl}, ''), ${j.url})`,
      })
      .from(uj)
      .innerJoin(j, eq(j.id, uj.jobId))
      .where(and(...base, statusCond))
      .orderBy(desc(effective), desc(sql`coalesce(${j.postedAt}, ${j.firstSeenAt})`))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db.select({ total: count() }).from(uj).innerJoin(j, eq(j.id, uj.jobId)).where(and(...base, statusCond)),
    db.select({ status: uj.status, n: count() }).from(uj).innerJoin(j, eq(j.id, uj.jobId)).where(and(...base)).groupBy(uj.status),
    db.select({ id: schema.searches.id, name: schema.searches.name }).from(schema.searches).where(eq(schema.searches.userId, userId)),
  ]);

  const byStatus = new Map(tabCounts.map((t) => [t.status, t.n]));
  const all = tabCounts.reduce((a, t) => a + t.n, 0);
  const keep = { min: sp.min, source: sp.source, search: sp.search, q: sp.q };
  const href = (s: string) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, status: s === "active" ? undefined : s })) if (v) qs.set(k, v);
    return `/jobs${qs.size ? `?${qs}` : ""}`;
  };
  const tabs = [
    { key: "active", label: "Active", href: href("active"), count: all - (byStatus.get("hidden") ?? 0) - (byStatus.get("rejected") ?? 0) },
    ...STATUSES.map((s) => ({ key: s, label: s[0].toUpperCase() + s.slice(1), href: href(s), count: byStatus.get(s) ?? 0, tone: STATUS_TONE[s] })),
    { key: "all", label: "All", href: href("all"), count: all },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Jobs"
        description="Every job your searches found, best fit first. Score = AI score when available, else the free rule score."
        actions={
          <Link href="/searches" className={buttonClass("secondary", "sm")}>
            Manage searches
          </Link>
        }
      />
      <LinkTabs items={tabs} active={status} />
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
        <button type="submit" className={buttonClass("secondary", "md")}>
          Filter
        </button>
      </form>

      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={<Briefcase />} title="No jobs here" description="Create a search and hit Run now, or loosen the filters." />
        ) : (
          <>
            <TableWrap>
              <table className="w-full text-[13px]">
                <thead className="border-b border-border text-left text-2xs uppercase tracking-wider text-subtle">
                  <tr>
                    <th className="px-4 py-2 font-medium">Score</th>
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
                      <td className="px-4 py-2">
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
                      </td>
                      <td className="px-2 py-2 text-xs text-muted">
                        {r.location || "—"}
                        {r.remote && !/remote/i.test(r.location) ? " · remote" : ""}
                      </td>
                      <td className="px-2 py-2 text-xs text-muted">{r.source}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-xs text-muted">
                        <RelativeTime value={r.postedAt ?? r.firstSeenAt} />
                      </td>
                      <td className="px-4 py-2">
                        <StatusPill status={r.status} />
                      </td>
                      <td className="px-4 py-2 text-right">{r.closed ? null : <ApplyButton jobId={r.jobId} url={r.applyUrl} />}</td>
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
