import { inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { normalizeRawJob, type NewJob } from "./normalize";
import type { RawJob } from "./types";

const j = schema.jobs;

/**
 * Normalize, dedupe (by fingerprint) and upsert. A re-seen job bumps lastSeenAt and fills gaps
 * (longer description wins; applyUrl/postedAt/domain/salary only if missing). Returns one row per unique job.
 */
export async function upsertJobs(raw: RawJob[], opts: { untrustedFrom?: number } = {}): Promise<{ id: number; isNew: boolean; fingerprint: string }[]> {
  const trusted = opts.untrustedFrom == null;
  const unique = new Map<string, NewJob>();
  for (const r of raw) {
    if (!r?.url || !r.title?.trim() || !r.company?.trim()) continue;
    const n = normalizeRawJob(r);
    const prev = unique.get(n.fingerprint);
    if (!prev || (n.description?.length ?? 0) > (prev.description?.length ?? 0)) unique.set(n.fingerprint, { ...prev, ...n });
  }
  let rows = [...unique.values()];
  if (!trusted) {
    // Untrusted input (a user's extension) may link to a shared job but never create one: a new job gets a fingerprint
    // only its poster matches, so a forged "Google | Engineer" row can't hand other users a phishing link or form.
    const known = new Set<string>();
    for (let i = 0; i < rows.length; i += 500) {
      const res = await db.select({ f: j.fingerprint }).from(j).where(inArray(j.fingerprint, rows.slice(i, i + 500).map((r) => r.fingerprint)));
      for (const r of res) known.add(r.f);
    }
    rows = rows.map((r) => (known.has(r.fingerprint) ? r : { ...r, fingerprint: `${r.fingerprint}#u${opts.untrustedFrom}` }));
  }
  const out: { id: number; isNew: boolean; fingerprint: string }[] = [];
  for (let i = 0; i < rows.length; i += 200) {
    const res = await db
      .insert(j)
      .values(rows.slice(i, i + 200))
      .onConflictDoUpdate({
        target: j.fingerprint,
        // Untrusted input (a user's extension) only adds new jobs; it never edits one other users already see.
        set: !trusted ? { lastSeenAt: sql`${j.lastSeenAt}` } : {
          lastSeenAt: sql`now()`,
          closed: sql`false`,
          description: sql`case when length(excluded.description) > length(${j.description}) then excluded.description else ${j.description} end`,
          applyUrl: sql`coalesce(${j.applyUrl}, excluded."applyUrl")`,
          postedAt: sql`coalesce(${j.postedAt}, excluded."postedAt")`,
          companyDomain: sql`coalesce(${j.companyDomain}, excluded."companyDomain")`,
          salary: sql`coalesce(${j.salary}, excluded.salary)`,
          ats: sql`coalesce(${j.ats}, excluded.ats)`,
          jobType: sql`case when ${j.jobType} = 'unknown' then excluded."jobType" else ${j.jobType} end`,
        },
      })
      // xmax = 0 only for freshly inserted rows.
      .returning({ id: j.id, fingerprint: j.fingerprint, isNew: sql<boolean>`(xmax = 0)` });
    out.push(...res);
  }
  return out;
}

/** Link jobs to a user. Returns only the job ids that were not linked before. */
export async function linkUserJobs(userId: number, searchId: number | null, jobIds: number[]): Promise<number[]> {
  const fresh: number[] = [];
  for (let i = 0; i < jobIds.length; i += 500) {
    const res = await db
      .insert(schema.userJobs)
      .values(jobIds.slice(i, i + 500).map((jobId) => ({ userId, jobId, searchId })))
      .onConflictDoNothing()
      .returning({ jobId: schema.userJobs.jobId });
    fresh.push(...res.map((r) => r.jobId));
  }
  return fresh;
}
