import { and, eq, gte, inArray, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { TRACKED } from "@/lib/statuses";
import { db, schema } from "@/db";
import { env } from "@/lib/env";
import { pickCv } from "@/lib/cv/pick";
import { sharedCached } from "@/lib/shared-cache";
import { eachLimit, type JobDef } from "@/lib/pipeline/run-job";
import { aiRerank } from "@/lib/scoring/rerank";
import { misfit, ruleScore } from "@/lib/scoring/rules";
import { getSetting } from "@/lib/settings";
import { getSource, SOURCES } from "@/lib/sources";
import { findIndexedJobs, linkUserJobs, upsertJobs } from "@/lib/sources/store";
import type { JobSource, RawJob } from "@/lib/sources/types";
import { normalKeywords } from "@/lib/sources/util";

/** Per-source result cap per run. */
const PER_SOURCE_LIMIT = 60;
const SOURCE_TIMEOUT_MS = 120_000;

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timed out after ${ms / 1000}s`)), ms))]);

export interface SearchRunResult {
  found: number;
  newJobs: number;
  bySource: Record<string, number>;
  failed: Record<string, string>;
  aiScored: number;
  summary: string;
}

/** Searches untouched this long are due again. */
export const STALE_MS = 6 * 3_600_000;
/**
 * The server waits an hour longer than the extension, so a live extension (checks every 5 min) always runs a search first
 * and the server only picks up users without one, or whose Chrome has been closed.
 */
const SERVER_GRACE_MS = 3_600_000;

export const serverMay = (s: JobSource) => !s.browserOnly && (!env.SERVER_SOURCES.length || env.SERVER_SOURCES.includes(s.id));

export async function getSearch(userId: number, searchId: number) {
  const [search] = await db
    .select()
    .from(schema.searches)
    .where(and(eq(schema.searches.id, searchId), eq(schema.searches.userId, userId)));
  if (!search) throw new Error("Search not found");
  return search;
}

/** Sources only the server can run; extension users get these from the server after their browser run. */
export const SERVER_ONLY_IDS = SOURCES.filter((s) => s.serverOnly).map((s) => s.id);

const SEARCH_CACHE_MS = 30 * 60_000;

/** Same query, same key: keyword order, case and spacing don't matter. */
export const searchKey = (source: string, q: { keywords: string; location: string; remoteOnly: boolean; jobType: string; maxAgeDays: number }) =>
  `search:${source}:${JSON.stringify([normalKeywords(q.keywords), q.location.trim().toLowerCase().replace(/\s+/g, " "), q.remoteOnly, q.jobType, q.maxAgeDays])}`;

/** Cached jobs come back from JSON: dates as strings. */
const revive = (r: RawJob): RawJob => ({ ...r, postedAt: r.postedAt ? new Date(r.postedAt) : null });

/**
 * Run one saved search end to end on the server. One failing source never kills the run.
 * `serverOnly`: just the sources browsers can't run (the extension already ran the rest); its summary is appended.
 */
export async function runSearch(userId: number, searchId: number, opts: { serverOnly?: boolean } = {}): Promise<SearchRunResult> {
  const search = await getSearch(userId, searchId);
  const sources = (search.sources.length ? SOURCES.filter((s) => search.sources.includes(s.id)) : SOURCES)
    .filter(serverMay)
    .filter((s) => !opts.serverOnly || s.serverOnly);
  const q = {
    keywords: search.keywords,
    location: search.location,
    remoteOnly: search.remoteOnly,
    jobType: search.jobType,
    maxAgeDays: search.maxAgeDays,
    limit: PER_SOURCE_LIMIT,
    userId,
  };
  const bySource: Record<string, number> = {};
  const failed: Record<string, string> = {};
  const raw: RawJob[] = [];
  await mapLimit(sources, 3, async (s) => {
    try {
      // Deadline leaves room for in-flight 20s fetches, so board sources return partial results instead of timing out.
      // Users with the same query share one fetch per source (results are public; the user's own scoring comes after),
      // across the web app, the worker and restarts (Postgres).
      const jobs = (await sharedCached(searchKey(s.id, q), () => withTimeout(s.search({ ...q, deadline: Date.now() + SOURCE_TIMEOUT_MS - 25_000 }), SOURCE_TIMEOUT_MS), SEARCH_CACHE_MS)).map(revive);
      raw.push(...jobs.slice(0, PER_SOURCE_LIMIT * 2));
      bySource[s.id] = jobs.length;
    } catch (err) {
      failed[s.id] = (err instanceof Error ? err.message : String(err)).slice(0, 160);
    }
  });
  if (!sources.length && !opts.serverOnly) failed.server = "this server runs none of this search's sources; the Jobingo extension does";
  await db.update(schema.searches).set({ serverRunAt: new Date() }).where(eq(schema.searches.id, search.id));
  return ingestSearch(userId, search, raw, bySource, failed, { partial: opts.serverOnly });
}

/**
 * Store, link, score and summarize what a run found: shared by server runs and extension runs.
 * `trusted: false` (extension input) never rewrites a job other users already have.
 */
export async function ingestSearch(
  userId: number,
  search: typeof schema.searches.$inferSelect,
  raw: RawJob[],
  bySource: Record<string, number>,
  failed: Record<string, string>,
  opts: { trusted?: boolean; partial?: boolean; indexOnly?: boolean } = {},
): Promise<SearchRunResult> {
  // Age filter here too, sources may ignore maxAgeDays.
  const cutoff = Date.now() - search.maxAgeDays * 86_400_000;
  const fresh = raw.filter((r) => !r.postedAt || r.postedAt.getTime() >= cutoff);
  const upserted = await upsertJobs(fresh, opts.trusted === false ? { untrustedFrom: userId } : {});
  // Plus what Jobingo already holds from every board and every user's past runs (the partial run already got these).
  const indexed = opts.partial ? [] : await findIndexedJobs(userId, search, search.sources);
  // Board finds and index hits overlap (this run's finds are in the index too), so count the union once.
  const fit = await fitting(search, [...new Set([...upserted.map((u) => u.id), ...indexed])]);
  const newLinks = await linkUserJobs(userId, search.id, fit);

  const aiScored = newLinks.length ? await scoreNewJobs(userId, search, newLinks) : 0;

  const newBySource: Record<string, number> = {};
  if (newLinks.length) {
    const rows = await db.select({ source: schema.jobs.source }).from(schema.jobs).where(inArray(schema.jobs.id, newLinks));
    for (const r of rows) newBySource[r.source] = (newBySource[r.source] ?? 0) + 1;
  }
  const parts = Object.entries(newBySource)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${v}`);
  const fails = Object.entries(failed).map(([k, v]) => `${k} failed: ${v}`);
  const matched = fit.length;
  const summary = `${matched} matching jobs, ${newLinks.length} new${parts.length ? ` (${parts.join(", ")})` : ""}${aiScored ? `; AI scored ${aiScored}` : ""}${fails.length ? `; ${fails.join("; ")}` : ""}`.slice(0, 1000);

  if (opts.indexOnly) {
    // New search: show what the index has now; leave lastRunAt empty so the boards still run right away.
    await db.update(schema.searches).set({ lastResult: `${summary} from Jobingo's index. Boards not searched yet`.slice(0, 1000) }).where(eq(schema.searches.id, search.id));
  } else if (opts.partial) {
    // Server-only sources after an extension run: add to the browser run's summary, leave lastRunAt alone.
    const [cur] = await db.select({ r: schema.searches.lastResult }).from(schema.searches).where(eq(schema.searches.id, search.id));
    const base = (cur?.r ?? "").replace(/ \| server: .*$/, "");
    await db.update(schema.searches).set({ lastResult: `${base} | server: ${summary}`.slice(0, 1000) }).where(eq(schema.searches.id, search.id));
  } else await db.update(schema.searches).set({ lastRunAt: new Date(), lastResult: summary }).where(eq(schema.searches.id, search.id));
  return { found: fresh.length, newJobs: newLinks.length, bySource, failed, aiScored, summary };
}

type Fit = Pick<typeof schema.searches.$inferSelect, "location" | "includeRemote" | "experience">;

/** The ids whose job fits the search's experience level and "city or remote" (the shared index keeps every job). */
async function fitting(search: Fit, ids: number[]): Promise<number[]> {
  if (!ids.length || (search.experience === "any" && !search.location.trim())) return ids;
  const ok = new Set<number>();
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await db
      .select({ id: schema.jobs.id, title: schema.jobs.title, description: schema.jobs.description, location: schema.jobs.location, remote: schema.jobs.remote })
      .from(schema.jobs)
      .where(inArray(schema.jobs.id, ids.slice(i, i + 500)));
    for (const r of rows) if (!misfit(r, search)) ok.add(r.id);
  }
  return ids.filter((id) => ok.has(id));
}

/** After a search is edited: drop its untouched ("new") jobs that no longer fit. Jobs the user acted on stay. */
export async function dropMisfits(userId: number, searchId: number): Promise<number> {
  const search = await getSearch(userId, searchId);
  const uj = schema.userJobs;
  const mine = and(eq(uj.userId, userId), eq(uj.searchId, searchId), eq(uj.status, "new"));
  const ids = (await db.select({ id: uj.jobId }).from(uj).where(mine)).map((r) => r.id);
  const keep = new Set(await fitting(search, ids));
  const drop = ids.filter((id) => !keep.has(id));
  for (let i = 0; i < drop.length; i += 500) await db.delete(uj).where(and(mine, inArray(uj.jobId, drop.slice(i, i + 500))));
  return drop.length;
}

/**
 * Delete a search. With dropJobs, also the jobs it found, except the application history (applied, interview…);
 * the other searches re-link any of the dropped ones they also match, so nothing they want goes missing.
 */
export async function deleteSearchAndJobs(userId: number, searchId: number, dropJobs: boolean): Promise<number> {
  const uj = schema.userJobs;
  const gone = dropJobs
    ? await db.delete(uj).where(and(eq(uj.userId, userId), eq(uj.searchId, searchId), notInArray(uj.status, [...TRACKED]))).returning({ id: uj.jobId })
    : [];
  await db.delete(schema.searches).where(and(eq(schema.searches.id, searchId), eq(schema.searches.userId, userId)));
  if (gone.length) {
    for (const s of await db.select().from(schema.searches).where(eq(schema.searches.userId, userId))) {
      const linked = await linkUserJobs(userId, s.id, await fitting(s, await findIndexedJobs(userId, s, s.sources)));
      if (linked.length) await scoreNewJobs(userId, s, linked);
    }
  }
  return gone.length;
}

/** Rule-score every new job (free), AI-rerank only the best few, pick a CV for the ones worth applying to. */
export async function scoreNewJobs(userId: number, search: typeof schema.searches.$inferSelect, jobIds: number[]): Promise<number> {
  const [profile] = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, userId));
  const cvRows = await db.select({ keywords: schema.cvs.keywords, targetRoles: schema.cvs.targetRoles }).from(schema.cvs).where(eq(schema.cvs.userId, userId));
  const cvKeywords = [...new Set(cvRows.flatMap((c) => c.keywords))];
  const titleTerms = cvRows.flatMap((c) => c.targetRoles.split(/[,\n]/).map((s) => s.trim()).filter(Boolean));
  const jobs = await db.select().from(schema.jobs).where(inArray(schema.jobs.id, jobIds));

  const scored = jobs.map((j) => ({
    job: j,
    // Undated boards (govt portals, Wellfound…): when Jobingo first saw the job is the best age it has.
    ...ruleScore({ ...j, postedAt: j.postedAt ?? j.firstSeenAt }, { profileSkills: profile?.skills ?? [], cvKeywords, search, titleTerms, userYears: parseFloat(profile?.facts.yearsExperience ?? "") }),
  }));
  for (const s of scored) {
    await db
      .update(schema.userJobs)
      .set({ score: s.score, updatedAt: new Date() })
      .where(and(eq(schema.userJobs.userId, userId), eq(schema.userJobs.jobId, s.job.id)));
  }
  // Rule reasons aren't stored: the detail page recomputes them for free.

  const ai = await getSetting(userId, "ai");
  const top = scored.filter((s) => s.score >= ai.rerankMinScore).sort((a, b) => b.score - a.score);
  const reranked = await aiRerank(
    userId,
    top.slice(0, ai.rerankTopN).map((s) => ({ jobId: s.job.id, title: s.job.title, company: s.job.company, location: s.job.location, description: s.job.description })),
  );

  if (cvRows.length) {
    for (const s of top) {
      const pick = await pickCv(userId, { title: s.job.title, description: s.job.description });
      if (pick) {
        await db
          .update(schema.userJobs)
          .set({ cvId: pick.cvId })
          .where(and(eq(schema.userJobs.userId, userId), eq(schema.userJobs.jobId, s.job.id), isNull(schema.userJobs.cvId)));
      }
    }
  }
  return reranked.length;
}

export const discoverJob: JobDef = {
  id: "discover",
  title: "Discover jobs",
  schedule: "*/30 * * * *",
  async run({ limit, userId }) {
    if (env.SERVER_SOURCES.includes("none")) return { processed: 0, succeeded: 0, failed: 0, message: "SERVER_SOURCES=none: users' extensions discover" };
    const staleBefore = new Date(Date.now() - STALE_MS - SERVER_GRACE_MS);
    const due = await db
      .select({ id: schema.searches.id, userId: schema.searches.userId, name: schema.searches.name })
      .from(schema.searches)
      .where(
        and(
          eq(schema.searches.active, true),
          or(isNull(schema.searches.lastRunAt), lt(schema.searches.lastRunAt, staleBefore)),
          userId ? eq(schema.searches.userId, userId) : undefined,
        ),
      )
      .orderBy(schema.searches.lastRunAt)
      .limit(limit ?? 200);
    // Searches an extension ran recently whose server-only sources (ATS web search) haven't run since.
    const serverOnly = SERVER_ONLY_IDS.filter((id) => serverMay(getSource(id)!));
    const extRan = serverOnly.length
      ? await db
          .select({ id: schema.searches.id, userId: schema.searches.userId, name: schema.searches.name })
          .from(schema.searches)
          .where(
            and(
              eq(schema.searches.active, true),
              gte(schema.searches.lastRunAt, staleBefore),
              or(isNull(schema.searches.serverRunAt), lt(schema.searches.serverRunAt, new Date(Date.now() - STALE_MS))),
              sql`(cardinality(${schema.searches.sources}) = 0 or ${schema.searches.sources} && array[${sql.join(serverOnly.map((id) => sql`${id}`), sql`, `)}]::text[])`,
              userId ? eq(schema.searches.userId, userId) : undefined,
            ),
          )
          .orderBy(schema.searches.serverRunAt)
          .limit(limit ?? 200)
      : [];
    let succeeded = 0;
    let failed = 0;
    let newJobs = 0;
    const notes: string[] = [];
    await eachLimit([...due, ...extRan.map((s) => ({ ...s, serverOnly: true }))], async (s) => {
      try {
        const r = await runSearch(s.userId, s.id, { serverOnly: "serverOnly" in s });
        succeeded++;
        newJobs += r.newJobs;
      } catch (err) {
        failed++;
        notes.push(`${s.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
    return { processed: due.length + extRan.length, succeeded, failed, message: `${newJobs} new jobs${notes.length ? `; ${notes.join("; ")}` : ""}` };
  },
};

/** A just-saved search: link the matching jobs Jobingo already has, instantly, before any board runs. */
export async function seedFromIndex(userId: number, searchId: number): Promise<SearchRunResult> {
  return ingestSearch(userId, await getSearch(userId, searchId), [], {}, {}, { indexOnly: true });
}
