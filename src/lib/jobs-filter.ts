import { eq, gte, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { schema } from "@/db";
import { STATUSES, TRACKED } from "@/lib/statuses";

export { STATUSES, TRACKED };

export type JobParams = { status?: string; min?: string; source?: string; search?: string; q?: string; page?: string; remote?: string; type?: string; days?: string; level?: string };
export const JOB_TYPES = ["internship", "fulltime", "parttime", "contract"] as const;
/** Same words as SENIOR in src/lib/scoring/rules.ts, as a Postgres word-boundary regex. */
const SENIOR_SQL = String.raw`\m(senior|sr|staff|principal|lead|head|director|manager|vp|chief|architect)\M`;

/** The Jobs page filter, shared with "Auto apply all" so both act on exactly the same set of jobs. */
export function jobFilter(userId: number, sp: JobParams) {
  const uj = schema.userJobs;
  const j = schema.jobs;
  const effective = sql<number>`coalesce(${uj.aiScore}, ${uj.score})`;
  const status = STATUSES.includes(sp.status as (typeof STATUSES)[number]) ? sp.status! : sp.status === "all" || sp.status === "tracked" ? sp.status : "active";
  const min = Math.max(0, Math.min(100, Number(sp.min) || 0));

  const base: SQL[] = [eq(uj.userId, userId)];
  if (min) base.push(gte(effective, min));
  if (sp.source) base.push(eq(j.source, sp.source));
  if (Number(sp.search)) base.push(eq(uj.searchId, Number(sp.search)));
  if (sp.remote === "remote") base.push(eq(j.remote, true));
  if (sp.remote === "onsite") base.push(eq(j.remote, false));
  if (JOB_TYPES.includes(sp.type as (typeof JOB_TYPES)[number])) base.push(eq(j.jobType, sp.type!));
  const days = Math.min(365, Number(sp.days) || 0);
  if (days > 0) base.push(sql`coalesce(${j.postedAt}, ${j.firstSeenAt}) >= now() - make_interval(days => ${days})`);
  if (sp.level === "entry") base.push(sql`${j.title} !~* ${SENIOR_SQL}`);
  if (sp.level === "senior") base.push(sql`${j.title} ~* ${SENIOR_SQL}`);
  if (sp.q?.trim()) {
    const like = `%${sp.q.trim().replace(/[%_]/g, "\\$&")}%`;
    base.push(or(ilike(j.title, like), ilike(j.company, like), ilike(j.location, like))!);
  }
  const statusCond =
    status === "all" ? undefined : status === "tracked" ? inArray(uj.status, [...TRACKED]) : status === "active" ? sql`${uj.status} not in ('hidden','rejected')` : eq(uj.status, status as string);
  return { status, base, statusCond, effective };
}
