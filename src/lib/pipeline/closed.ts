import { eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { BROWSER_UA, pLimit } from "@/lib/sources/util";
import type { JobDef } from "./run-job";

/** Pages per site per run, so no site sees a burst. */
const PER_SITE = 10;
/** Boards that ban an IP for opening job pages (Rozee 403s after ~10, LinkedIn 429s): the crawler needs them more. */
const SKIP_SOURCES = ["rozee", "linkedin"];
/** Older than this (by posted date, else first seen) and not listed for 2 days = closed, no page check needed. */
export const MAX_AGE_DAYS = 45;

/** Close old jobs no board listed lately. A board listing one again reopens it (upsertJobs). */
export async function closeStale(days = MAX_AGE_DAYS): Promise<number> {
  const j = schema.jobs;
  const r = await db
    .update(j)
    .set({ closed: true })
    .where(sql`not ${j.closed} and coalesce(${j.postedAt}, ${j.firstSeenAt}) < now() - make_interval(days => ${days}) and ${j.lastSeenAt} < now() - interval '2 days'`)
    .returning({ id: j.id });
  return r.length;
}

const CLOSED_TEXT =
  /no longer (accepting|available|active|taking applications)|(job|position|vacancy|posting|listing|advert) (has )?(expired|been (filled|closed|removed))|(job|position|vacancy|posting|listing) is (closed|no longer)|applications? (are |is )?(now )?closed|job not found/i;

/** "closed" when the board says so, "open" when the page loads, "unknown" when blocked or down (try later). */
export function classify(status: number, url: string, finalUrl: string, html: string): "closed" | "open" | "unknown" {
  if (status === 404 || status === 410) return "closed";
  if (status < 200 || status >= 300) return "unknown";
  const u = new URL(finalUrl);
  // Greenhouse sends a filled job to the board with ?error=true; many boards send it to their home page.
  if ((u.pathname === "/" && new URL(url).pathname !== "/") || u.searchParams.get("error") === "true") return "closed";
  const text = html.slice(0, 400_000).replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
  return CLOSED_TEXT.test(text) ? "closed" : "open";
}

/**
 * Open each open job page no board listing has shown for 2 days (ones users can still act on first),
 * and mark it closed when it's gone. A page that loads counts as "still listed" (keeps it from being pruned).
 * One request at a time per site, so a board never sees a burst.
 */
export async function checkClosed(limit = 80, ids?: number[]) {
  const j = schema.jobs;
  const jobs = await db
    .select({ id: j.id, url: j.url })
    .from(j)
    .where(
      ids
        ? inArray(j.id, ids)
        : sql`not ${j.closed} and ${j.source} not in (${sql.join(SKIP_SOURCES.map((s) => sql`${s}`), sql`, `)}) and ${j.lastSeenAt} < now() - interval '2 days' and coalesce(${j.checkedAt}, 'epoch') < now() - interval '2 days'
          and ${j.fingerprint} not like '%#u%'`,
    )
    .orderBy(sql`exists (select 1 from user_jobs uj where uj."jobId" = ${j.id} and uj.status in ('new', 'saved', 'applying')) desc`, sql`coalesce(${j.checkedAt}, 'epoch')`, j.id)
    .limit(limit);
  const byHost = new Map<string, typeof jobs>();
  for (const job of jobs) {
    const host = URL.canParse(job.url) ? new URL(job.url).hostname : "";
    byHost.set(host, [...(byHost.get(host) ?? []), job]);
  }
  const out = { closed: 0, open: 0, unknown: 0 };
  const limitHosts = pLimit(4);
  await Promise.all(
    [...byHost.values()].map((list) =>
      limitHosts(async () => {
        for (const job of list.slice(0, PER_SITE)) {
          let r: ReturnType<typeof classify> = "unknown";
          let status = 0;
          try {
            const res = await fetch(job.url, { headers: { "User-Agent": BROWSER_UA }, redirect: "follow", signal: AbortSignal.timeout(15_000) });
            status = res.status;
            r = classify(res.status, job.url, res.url || job.url, res.ok ? await res.text() : "");
          } catch {
            // timeout, DNS, TLS: unknown
          }
          out[r]++;
          await db
            .update(j)
            .set({ checkedAt: sql`now()`, ...(r === "closed" ? { closed: true } : r === "open" ? { lastSeenAt: sql`now()` } : {}) })
            .where(eq(j.id, job.id));
          if (status === 403 || status === 429) break; // the site is pushing back: leave it alone this run
        }
      }),
    ),
  );
  return out;
}

export const closedJob: JobDef = {
  id: "check-closed",
  title: "Mark jobs that were taken down as closed",
  schedule: "*/20 * * * *",
  async run({ limit }) {
    const old = await closeStale();
    const r = await checkClosed(limit ?? 200);
    const n = r.closed + r.open + r.unknown;
    // "couldn't be checked" = blocked/down pages, retried later: not a failure of the run.
    return { processed: n + old, succeeded: n + old, failed: 0, message: `${old} closed as over ${MAX_AGE_DAYS} days old; pages: ${r.closed} closed, ${r.open} still open, ${r.unknown} couldn't be checked` };
  },
};
