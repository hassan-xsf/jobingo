"use server";

import { and, count, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { db, schema } from "@/db";
import { autoApplyNow, resolveTarget } from "@/lib/apply/auto";
import { findContactsForJob } from "@/lib/contacts";
import { requireUserId } from "@/lib/current-user";
import { jobFilter, STATUSES, TRACKED, type JobParams } from "@/lib/jobs-filter";
import { linkUserJobs } from "@/lib/sources/store";
import { draftEmailForJob } from "@/lib/email/compose";
import { coldEmailOff } from "./cold-email";
import { fail, ok, toFailure, type ActionResult } from "./result";

const Status = z.enum(STATUSES);

async function ownedJobId(fd: FormData): Promise<{ userId: number; jobId: number } | null> {
  const userId = await requireUserId();
  const jobId = Number(fd.get("jobId"));
  if (!Number.isInteger(jobId) || jobId <= 0) return null;
  const [row] = await db
    .select({ jobId: schema.userJobs.jobId })
    .from(schema.userJobs)
    .where(and(eq(schema.userJobs.userId, userId), eq(schema.userJobs.jobId, jobId)));
  return row ? { userId, jobId } : null;
}

/** Other modules return varied shapes ({error}, {message}, counts…); turn any into one line. */
function describe(r: unknown, fallback: string): ActionResult {
  if (r && typeof r === "object") {
    const o = r as Record<string, unknown>;
    if (typeof o.error === "string" && o.error) return fail(o.error);
    if (typeof o.message === "string" && o.message) return o.ok === false ? fail(o.message) : ok(o.message);
    const parts = Object.entries(o)
      .filter(([, v]) => typeof v === "number" || typeof v === "string" || typeof v === "boolean")
      .map(([k, v]) => `${k}: ${v}`);
    if (parts.length) return ok(`${fallback} (${parts.join(", ")})`);
    if (Array.isArray(r)) return ok(`${fallback} (${r.length})`);
  }
  return ok(fallback);
}

export async function setJobStatus(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const owned = await ownedJobId(fd);
    if (!owned) return fail("Job not found");
    const status = Status.safeParse(fd.get("status"));
    if (!status.success) return fail("Bad status");
    await db
      .update(schema.userJobs)
      .set({ status: status.data, updatedAt: new Date(), ...(status.data === "applied" ? { appliedAt: new Date() } : {}) })
      .where(and(eq(schema.userJobs.userId, owned.userId), eq(schema.userJobs.jobId, owned.jobId)));
    revalidatePath(`/jobs/${owned.jobId}`);
    revalidatePath("/jobs");
    return ok(`Marked ${status.data}`);
  } catch (err) {
    return toFailure(err);
  }
}

export async function setJobCv(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const owned = await ownedJobId(fd);
    if (!owned) return fail("Job not found");
    const cvId = Number(fd.get("cvId")) || null;
    if (cvId) {
      const [cv] = await db.select({ id: schema.cvs.id }).from(schema.cvs).where(and(eq(schema.cvs.id, cvId), eq(schema.cvs.userId, owned.userId)));
      if (!cv) return fail("CV not found");
    }
    await db
      .update(schema.userJobs)
      .set({ cvId, updatedAt: new Date() })
      .where(and(eq(schema.userJobs.userId, owned.userId), eq(schema.userJobs.jobId, owned.jobId)));
    revalidatePath(`/jobs/${owned.jobId}`);
    return ok("CV updated");
  } catch (err) {
    return toFailure(err);
  }
}

export async function saveJobNotes(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const owned = await ownedJobId(fd);
    if (!owned) return fail("Job not found");
    await db
      .update(schema.userJobs)
      .set({ notes: String(fd.get("notes") ?? "").slice(0, 5000), updatedAt: new Date() })
      .where(and(eq(schema.userJobs.userId, owned.userId), eq(schema.userJobs.jobId, owned.jobId)));
    revalidatePath(`/jobs/${owned.jobId}`);
    return ok("Notes saved");
  } catch (err) {
    return toFailure(err);
  }
}

export async function findContactsAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const owned = await ownedJobId(fd);
    if (!owned) return fail("Job not found");
    const r = await findContactsForJob(owned.userId, owned.jobId);
    revalidatePath(`/jobs/${owned.jobId}`);
    return describe(r, "Contact search done");
  } catch (err) {
    return toFailure(err);
  }
}

export async function draftEmailAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const owned = await ownedJobId(fd);
    if (!owned) return fail("Job not found");
    const contactId = Number(fd.get("contactId")) || undefined;
    const r = await draftEmailForJob(owned.userId, owned.jobId, contactId);
    revalidatePath(`/jobs/${owned.jobId}`);
    if ("error" in r) return fail(r.error);
    return ok(`Draft #${r.emailId} created. Review it in Cold email.`);
  } catch (err) {
    return toFailure(err);
  }
}

export async function autoApplyAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const owned = await ownedJobId(fd);
    if (!owned) return fail("Job not found");
    // Unsupported ATS: say so without logging a skipped application.
    const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, owned.jobId));
    if (!job || !resolveTarget(job)) return fail("Auto-apply works on Greenhouse, Lever and Ashby forms only. Fill this one with the extension.");
    const r = await autoApplyNow(owned.userId, owned.jobId); // daily cap, concurrency and "already applied" guards
    revalidatePath(`/jobs/${owned.jobId}`);
    revalidatePath("/applications");
    return describe(r, "Auto-apply finished");
  } catch (err) {
    return toFailure(err);
  }
}

/** Apply page opened without the extension: the job is "applying" until the user says whether they sent it. */
export async function startManualApply(jobId: number): Promise<void> {
  const userId = await requireUserId();
  if (!Number.isInteger(jobId) || jobId <= 0) return;
  const uj = schema.userJobs;
  await db
    .update(uj)
    .set({ status: "applying", updatedAt: new Date() })
    .where(and(eq(uj.userId, userId), eq(uj.jobId, jobId), inArray(uj.status, ["new", "saved", "attention"])));
  revalidatePath("/jobs");
  revalidatePath(`/jobs/${jobId}`);
}

/** "Yes, I applied": mark it applied and log a manual application (once: an already-applied job is left alone). */
export async function confirmManualApply(jobId: number): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    if (!Number.isInteger(jobId) || jobId <= 0) return fail("Job not found");
    const uj = schema.userJobs;
    const [row] = await db
      .update(uj)
      .set({ status: "applied", appliedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(uj.userId, userId), eq(uj.jobId, jobId), notInArray(uj.status, [...TRACKED])))
      .returning({ cvId: uj.cvId });
    if (row) {
      const [job] = await db.select({ url: sql<string>`coalesce(nullif(${schema.jobs.applyUrl}, ''), ${schema.jobs.url})` }).from(schema.jobs).where(eq(schema.jobs.id, jobId));
      await db.insert(schema.applications).values({ userId, jobId, cvId: row.cvId, method: "manual", status: "submitted", url: job?.url });
    }
    revalidatePath("/jobs");
    revalidatePath(`/jobs/${jobId}`);
    revalidatePath("/applications");
    return ok("Marked applied");
  } catch (err) {
    return toFailure(err);
  }
}

/** Browse → open a job from the shared index: add it to the user's jobs (no search), then show its page. */
export async function openJob(fd: FormData): Promise<void> {
  const userId = await requireUserId();
  const jobId = Number(fd.get("jobId"));
  if (!Number.isInteger(jobId) || jobId <= 0) notFound();
  const [job] = await db.select({ id: schema.jobs.id, fp: schema.jobs.fingerprint }).from(schema.jobs).where(eq(schema.jobs.id, jobId));
  // Another user's private browser find is not browsable.
  if (!job || (job.fp.includes("#u") && !job.fp.endsWith(`#u${userId}`))) notFound();
  await linkUserJobs(userId, null, [jobId]);
  redirect(`/jobs/${jobId}`);
}

const APPLY_ALL_MAX = 100;

/** Jobs matching the Jobs page filter that are still worth applying to, best fit first, for the extension to work through. */
export async function applyAllQueue(sp: JobParams): Promise<{ jobId: number; url: string }[]> {
  const userId = await requireUserId();
  const { base, statusCond, effective } = jobFilter(userId, sp);
  const uj = schema.userJobs;
  const j = schema.jobs;
  return db
    .select({ jobId: j.id, url: sql<string>`coalesce(nullif(${j.applyUrl}, ''), ${j.url})` })
    .from(uj)
    .innerJoin(j, eq(j.id, uj.jobId))
    .where(and(...base, statusCond, eq(j.closed, false), sql`${uj.status} in ('new','saved','applying')`))
    .orderBy(desc(effective), desc(sql`coalesce(${j.postedAt}, ${j.firstSeenAt})`))
    .limit(APPLY_ALL_MAX);
}

/** The Jobs page filter (any status tab but Active, which would skip hidden ones), minus the application history. */
function removable(userId: number, sp: JobParams, withApplied: boolean) {
  const { base, statusCond } = jobFilter(userId, { ...sp, status: sp.status || "all" });
  return and(...base, statusCond, withApplied ? undefined : notInArray(schema.userJobs.status, [...TRACKED]));
}

/** How many jobs the filter holds, and how many of those are application history (applied, interview…). */
export async function removeJobsCount(sp: JobParams): Promise<{ n: number; applied: number }> {
  const userId = await requireUserId();
  const uj = schema.userJobs;
  const [r] = await db
    .select({ n: count(), applied: sql<number>`count(*) filter (where ${inArray(uj.status, [...TRACKED])})::int` })
    .from(uj)
    .innerJoin(schema.jobs, eq(schema.jobs.id, uj.jobId))
    .where(removable(userId, sp, true));
  return r;
}

/** Remove every job matching the filter (applied ones only when asked); optionally delete the search too so it can't re-add them. */
export async function removeJobs(sp: JobParams, opts: { dropSearch: boolean; withApplied: boolean }): Promise<string> {
  const userId = await requireUserId();
  const uj = schema.userJobs;
  const ids = db.select({ id: uj.jobId }).from(uj).innerJoin(schema.jobs, eq(schema.jobs.id, uj.jobId)).where(removable(userId, sp, opts.withApplied));
  const gone = await db.delete(uj).where(and(eq(uj.userId, userId), inArray(uj.jobId, ids))).returning({ id: uj.jobId });
  const searchId = Number(sp.search);
  if (opts.dropSearch && searchId) await db.delete(schema.searches).where(and(eq(schema.searches.id, searchId), eq(schema.searches.userId, userId)));
  revalidatePath("/jobs");
  revalidatePath("/searches");
  return `Removed ${gone.length} job${gone.length === 1 ? "" : "s"}${opts.dropSearch && searchId ? " and the search" : ""}`;
}

/**
 * Jobs page bulk bar: hide (or restore) the ticked jobs, or the one row whose button was pressed.
 * Hidden jobs leave every tab but Hidden, and Auto apply all never picks them.
 */
export async function bulkJobStatus(fd: FormData): Promise<void> {
  const userId = await requireUserId();
  // A row's own button sends "one" = "<jobId>:<status>"; the bar's buttons send "to" with the ticked jobIds.
  const [oneId, oneTo] = String(fd.get("one") ?? "").split(":");
  const status = Status.safeParse(oneId ? oneTo : fd.get("to"));
  if (!status.success) return;
  const ids = (oneId ? [oneId] : fd.getAll("jobId")).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
  if (!ids.length) return;
  await db
    .update(schema.userJobs)
    .set({ status: status.data, updatedAt: new Date() })
    .where(and(eq(schema.userJobs.userId, userId), inArray(schema.userJobs.jobId, ids)));
  revalidatePath("/jobs");
}
