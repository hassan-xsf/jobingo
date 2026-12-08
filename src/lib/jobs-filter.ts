import { eq, gte, ilike, or, sql, type SQL } from "drizzle-orm";
import { schema } from "@/db";

export const STATUSES = ["new", "saved", "applying", "attention", "applied", "interview", "offer", "rejected", "hidden"] as const;
export type JobParams = { status?: string; min?: string; source?: string; search?: string; q?: string; page?: string };

/** The Jobs page filter, shared with "Auto apply all" so both act on exactly the same set of jobs. */
export function jobFilter(userId: number, sp: JobParams) {
  const uj = schema.userJobs;
  const j = schema.jobs;
  const effective = sql<number>`coalesce(${uj.aiScore}, ${uj.score})`;
  const status = STATUSES.includes(sp.status as (typeof STATUSES)[number]) ? sp.status! : sp.status === "all" ? "all" : "active";
  const min = Math.max(0, Math.min(100, Number(sp.min) || 0));

  const base: SQL[] = [eq(uj.userId, userId)];
  if (min) base.push(gte(effective, min));
  if (sp.source) base.push(eq(j.source, sp.source));
  if (Number(sp.search)) base.push(eq(uj.searchId, Number(sp.search)));
  if (sp.q?.trim()) {
    const like = `%${sp.q.trim().replace(/[%_]/g, "\\$&")}%`;
    base.push(or(ilike(j.title, like), ilike(j.company, like), ilike(j.location, like))!);
  }
  const statusCond = status === "all" ? undefined : status === "active" ? sql`${uj.status} not in ('hidden','rejected')` : eq(uj.status, status as string);
  return { status, base, statusCond, effective };
}
