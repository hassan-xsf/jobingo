import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { HTML_BOARDS } from "./html-boards";
import { jobKey, normalizeRawJob, samePlace, type NewJob } from "./normalize";
import { TAB_BOARDS } from "./tab-boards";
import type { RawJob, SourceQuery } from "./types";
import { keywordStems, matchesQuery } from "./util";

const j = schema.jobs;

/**
 * Job-link pattern per browser board, anchored to the start of the hostname: "evil.example/olx.com.pk/item/x" fails.
 * Patterns without a domain ("/desc/123") never match, so those boards' finds stay private.
 */
const BOARD_LINK = new Map<string, RegExp>(
  [...TAB_BOARDS.map((b) => [b.id, b.tab.cfg.link] as const), ...HTML_BOARDS.map((b) => [b.id, b.html.cfg.link] as const)].map(([id, l]) => [id, new RegExp(`^(?:[a-z0-9-]+\\.)*(?:${l})`, "i")]),
);
/** Home site of boards whose link pattern has no domain, and of server sources the extension also runs. */
const BOARD_HOST: Record<string, string> = {
  glassdoor: "glassdoor.com",
  jooble: "jooble.org",
  naukrigulf: "naukrigulf.com",
  dice: "dice.com",
  bayt: "bayt.com",
  indeed: "indeed.com",
  himalayas: "himalayas.app",
  rozee: "rozee.pk",
  linkedin: "linkedin.com",
};
const LINK_ONLY = new Map<string, RegExp>([...TAB_BOARDS.map((b) => [b.id, b.tab.cfg.link] as const)].map(([id, l]) => [id, new RegExp(l, "i")]));

/** The link really is a job page on that board's own site (https). */
export function onBoard(source: string, url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    if (BOARD_LINK.get(source)?.test(u.hostname + u.pathname)) return true;
    const host = BOARD_HOST[source];
    const pattern = LINK_ONLY.get(source);
    return !!host && (u.hostname === host || u.hostname.endsWith(`.${host}`)) && (!pattern || pattern.test(u.pathname + u.search));
  } catch {
    return false;
  }
}

/**
 * Normalize, dedupe (by fingerprint) and upsert. A re-seen job bumps lastSeenAt and fills gaps
 * (longer description wins; applyUrl/postedAt/domain/salary only if missing). Returns one row per unique job.
 */
export async function upsertJobs(raw: RawJob[], opts: { untrustedFrom?: number } = {}): Promise<{ id: number; isNew: boolean; fingerprint: string }[]> {
  const trusted = opts.untrustedFrom == null;
  const unique = new Map<string, NewJob>();
  const normalized = await onOtherBoard(raw.filter((r) => r?.url && r.title?.trim() && r.company?.trim()).map(normalizeRawJob));
  for (const n of normalized) {
    const prev = unique.get(n.fingerprint);
    if (!prev || (n.description?.length ?? 0) > (prev.description?.length ?? 0)) unique.set(n.fingerprint, { ...prev, ...n });
  }
  let rows = [...unique.values()];
  if (!trusted) {
    // Untrusted input (a user's extension) joins the shared pool (Browse, every user's searches) only when its link is
    // a job page on that board's own site over https, so a forged "Google | Engineer" row can't hand other users a
    // phishing link or form. Anything else gets a fingerprint only its poster matches.
    // shortcut: title/company text is still the reporter's word; add a per-user cap or a reporter column if abused.
    const known = new Set<string>();
    for (let i = 0; i < rows.length; i += 500) {
      const res = await db.select({ f: j.fingerprint }).from(j).where(inArray(j.fingerprint, rows.slice(i, i + 500).map((r) => r.fingerprint)));
      for (const r of res) known.add(r.f);
    }
    const shareable = new Set(rows.filter((r) => !known.has(r.fingerprint) && onBoard(r.source, r.url)).map((r) => r.fingerprint));
    // A private copy saved before (anyone's) becomes the shared row, so nobody ends up with a duplicate.
    // shortcut: split_part can't use the fingerprint index; fine at this size, add an expression index when jobs grows past ~1M.
    const priv = shareable.size
      ? await db
          .select({ f: j.fingerprint })
          .from(j)
          .where(and(inArray(sql`split_part(${j.fingerprint}, '#u', 1)`, [...shareable]), sql`${j.fingerprint} like '%#u%'`))
      : [];
    for (const { f } of priv) {
      const base = f.split("#u")[0];
      if (known.has(base)) continue;
      await db.update(j).set({ fingerprint: base, lastSeenAt: sql`now()` }).where(eq(j.fingerprint, f));
      known.add(base);
    }
    rows = rows.map((r) => (known.has(r.fingerprint) || shareable.has(r.fingerprint) ? r : { ...r, fingerprint: `${r.fingerprint}#u${opts.untrustedFrom}` }));
  }
  const out: { id: number; isNew: boolean; fingerprint: string }[] = [];
  for (let i = 0; i < rows.length; i += 200) {
    const res = await db
      .insert(j)
      .values(rows.slice(i, i + 200))
      .onConflictDoUpdate({
        target: j.fingerprint,
        // Untrusted input (a user's extension) only adds new jobs; it never edits one other users already see.
        // Untrusted: only the "still listed" timestamp (keeps it from being pruned), never content.
        set: !trusted ? { lastSeenAt: sql`now()` } : {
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

/**
 * A job already stored from another board under a slightly different place ("Pakistan" vs "Lahore") takes that row's
 * fingerprint, so the upsert below updates it instead of adding a duplicate. Same board + other place = another opening.
 */
async function onOtherBoard(rows: NewJob[]): Promise<NewJob[]> {
  const keys = [...new Set(rows.map((r) => jobKey(r.fingerprint)))];
  const byKey = new Map<string, { f: string; source: string }[]>();
  // shortcut: the split_part key can't use an index; fine for a few thousand jobs, add an expression index past ~100k.
  for (let i = 0; i < keys.length; i += 500) {
    const res = await db
      .select({ f: j.fingerprint, source: j.source })
      .from(j)
      .where(and(inArray(sql`split_part(${j.fingerprint}, '|', 1) || '|' || split_part(${j.fingerprint}, '|', 2)`, keys.slice(i, i + 500)), sql`${j.fingerprint} not like '%#u%'`))
      .orderBy(j.id);
    for (const r of res) byKey.set(jobKey(r.f), [...(byKey.get(jobKey(r.f)) ?? []), r]);
  }
  return rows.map((r) => {
    const stored = byKey.get(jobKey(r.fingerprint)) ?? [];
    if (stored.some((s) => s.f === r.fingerprint)) return r;
    const hit = stored.find((s) => s.source !== r.source && samePlace(s.f, r.fingerprint));
    return hit ? { ...r, fingerprint: hit.f } : r;
  });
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

/**
 * Jobs already in the shared table that match a search: every board's past finds, from every user's runs, so a new
 * search starts with results before any board is fetched. Never another user's private (browser-only) rows.
 */
export async function findIndexedJobs(userId: number, q: Pick<SourceQuery, "keywords" | "location" | "remoteOnly" | "jobType" | "maxAgeDays">, sources: string[], limit = 300): Promise<number[]> {
  const cutoff = new Date(Date.now() - q.maxAgeDays * 86_400_000);
  const stems = keywordStems(q.keywords);
  const conds: (SQL | undefined)[] = [
    eq(j.closed, false),
    sql`coalesce(${j.postedAt}, ${j.firstSeenAt}) >= ${cutoff.toISOString()}::timestamptz`,
    or(sql`${j.fingerprint} not like '%#u%'`, sql`${j.fingerprint} like ${`%#u${userId}`}`),
    sources.length ? inArray(j.source, sources) : undefined,
    stems.length ? or(...stems.map((w) => sql`${j.title} ilike ${`%${w}%`}`)) : undefined,
    q.remoteOnly ? eq(j.remote, true) : undefined,
  ];
  const rows = await db
    .select({ id: j.id, title: j.title, description: sql<string>`left(${j.description}, 3000)`, location: j.location, remote: j.remote, jobType: j.jobType, postedAt: j.postedAt })
    .from(j)
    .where(and(...conds))
    .orderBy(desc(sql`coalesce(${j.postedAt}, ${j.firstSeenAt})`))
    .limit(2000);
  return rows.filter((r) => matchesQuery(r, q)).slice(0, limit).map((r) => r.id);
}
