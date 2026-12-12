import { and, count, desc, eq, gte, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { Globe } from "lucide-react";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { SOURCES } from "@/lib/sources";
import { openJob } from "@/app/actions/jobs";
import { Card } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { EmptyState, PageHeader, TableWrap } from "@/components/ui/misc";
import { Pagination } from "@/components/ui/pagination";
import { RelativeTime } from "@/components/ui/relative-time";
import { collapseDupes, moreNote } from "@/lib/collapse";

export const metadata = { title: "Browse jobs" };

const PAGE_SIZE = 50;
const PK_SOURCES = SOURCES.filter((s) => s.region === "pk");
const PK_PLACE = "pakistan|lahore|karachi|islamabad|rawalpindi|faisalabad|peshawar|multan|quetta|sialkot|gujranwala|hyderabad|sukkur|bahawalpur|sargodha|abbottabad|punjab|sindh|khyber|balochistan";

type Params = { q?: string; city?: string; source?: string; days?: string; scope?: string; page?: string };

/** Every job Jobingo holds (crawled boards + everyone's searches), newest first: the job board itself. */
export default async function BrowsePage({ searchParams }: { searchParams: Promise<Params> }) {
  const userId = await requireUserId();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const days = [1, 3, 7, 30].includes(Number(sp.days)) ? Number(sp.days) : 0;
  const scope = sp.scope === "all" ? "all" : "pk";
  const j = schema.jobs;
  const seen = sql`coalesce(${j.postedAt}, ${j.firstSeenAt})`;
  const esc = (s: string) => `%${s.trim().replace(/[%_\\]/g, "\\$&")}%`;

  const where: (SQL | undefined)[] = [
    eq(j.closed, false),
    // Other users' private browser finds stay private.
    or(sql`${j.fingerprint} not like '%#u%'`, sql`${j.fingerprint} like ${`%#u${userId}`}`),
    scope === "pk" ? or(inArray(j.source, PK_SOURCES.map((s) => s.id)), sql`${j.location} ~* ${PK_PLACE}`) : undefined,
    sp.q?.trim() ? or(ilike(j.title, esc(sp.q)), ilike(j.company, esc(sp.q))) : undefined,
    sp.city?.trim() ? ilike(j.location, esc(sp.city)) : undefined,
    sp.source ? eq(j.source, sp.source) : undefined,
    days ? sql`${seen} >= now() - make_interval(days => ${days})` : undefined,
  ];
  const cond = and(...where);
  const [found, [{ total }], [{ today }]] = await Promise.all([
    db
      .select({ id: j.id, title: j.title, company: j.company, location: j.location, remote: j.remote, source: j.source, jobType: j.jobType, salary: j.salary, postedAt: j.postedAt, firstSeenAt: j.firstSeenAt })
      .from(j)
      .where(cond)
      .orderBy(desc(seen), desc(j.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db.select({ total: count() }).from(j).where(cond),
    db.select({ today: count() }).from(j).where(and(cond, gte(j.firstSeenAt, sql`now() - interval '24 hours'`))),
  ]);
  const rows = collapseDupes(found);
  const name = new Map(SOURCES.map((s) => [s.id, s.name]));
  const keep = { q: sp.q, city: sp.city, source: sp.source, days: sp.days, scope: sp.scope };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Browse jobs"
        description={`${total.toLocaleString()} jobs, ${today.toLocaleString()} new in the last 24 hours. Every board is checked for new posts every few minutes; open one to add it to your jobs.`}
      />
      <form className="flex flex-wrap items-end gap-2" action="/browse">
        <Input name="q" placeholder="Title or company" defaultValue={sp.q} className="w-56" aria-label="Title or company" />
        <Input name="city" placeholder="City" defaultValue={sp.city} className="w-36" aria-label="City" />
        <Select name="source" defaultValue={sp.source ?? ""} aria-label="Board" className="w-44">
          <option value="">All boards</option>
          {(scope === "pk" ? PK_SOURCES : SOURCES).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select name="days" defaultValue={sp.days ?? ""} aria-label="Posted within" className="w-36">
          <option value="">Any time</option>
          <option value="1">Last 24 hours</option>
          <option value="3">Last 3 days</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
        </Select>
        <Select name="scope" defaultValue={scope} aria-label="Region" className="w-36">
          <option value="pk">Pakistan</option>
          <option value="all">Everywhere</option>
        </Select>
        <button type="submit" className={buttonClass("secondary", "md")}>
          Filter
        </button>
      </form>

      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={<Globe />} title="No jobs match" description="Loosen the filters. New jobs arrive every few minutes." />
        ) : (
          <>
            <TableWrap>
              <table className="w-full text-[13px]">
                <thead className="border-b border-border text-left text-2xs uppercase tracking-wider text-subtle">
                  <tr>
                    <th className="px-4 py-2 font-medium">Job</th>
                    <th className="px-2 py-2 font-medium">Location</th>
                    <th className="px-2 py-2 font-medium">Board</th>
                    <th className="px-4 py-2 font-medium">Posted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((r) => (
                    <tr key={r.id} className="hover:bg-surface-2">
                      <td className="max-w-md px-4 py-2">
                        <form action={openJob}>
                          <input type="hidden" name="jobId" value={r.id} />
                          <button type="submit" className="text-left font-medium text-fg hover:underline">
                            {r.title}
                          </button>
                        </form>
                        <div className="text-xs text-muted">
                          {r.company}
                          {r.jobType !== "unknown" ? ` · ${r.jobType}` : ""}
                          {r.salary ? ` · ${r.salary}` : ""}
                        </div>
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
                      <td className="px-2 py-2 text-xs text-muted">{name.get(r.source) ?? r.source}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-xs text-muted">
                        <RelativeTime value={r.postedAt ?? r.firstSeenAt} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} basePath="/browse" params={keep} />
          </>
        )}
      </Card>
    </div>
  );
}
