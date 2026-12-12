import * as cheerio from "cheerio";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { parseAtsUrl } from "@/lib/sources/ats-discovery";
import { parseLinkedInJobHtml } from "@/lib/sources/linkedin";
import { guessJobType } from "@/lib/sources/normalize";
import { mapSmartRecruiters } from "@/lib/sources/smartrecruiters";
import { fetchJson, fetchText, guessAts, HttpError, stripHtml } from "@/lib/sources/util";
import type { JobDef } from "./run-job";

type Row = { id: number; url: string; externalId: string | null; title: string };

/** Boards whose listings carry no description: how to read one job's page. Returns description (+ apply link). */
const READERS: Record<string, { perRun: number; gapMs: number; read: (r: Row) => Promise<{ description: string; applyUrl?: string | null; jobType?: string }> }> = {
  // Guest fragment, same as linkedin.ts search; slow and few per run so the crawler's LinkedIn calls stay un-throttled.
  linkedin: {
    perRun: 30,
    gapMs: 2500,
    read: async (r) => parseLinkedInJobHtml(await fetchText(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${r.externalId}`, { headers: { Accept: "text/html" } })),
  },
  breezy: { perRun: 40, gapMs: 500, read: async (r) => ({ description: stripHtml(cheerio.load(await fetchText(r.url))(".description").first().html() ?? "") }) },
  // SmartRecruiters' Pakistan-wide search lists no description: the posting API has it (and the employment type).
  srsearch: {
    perRun: 60,
    gapMs: 300,
    read: async (r) => {
      const ref = parseAtsUrl(r.url);
      if (ref?.ats !== "smartrecruiters" || !ref.jobId) return { description: "" };
      const p = await fetchJson<Parameters<typeof mapSmartRecruiters>[0]>(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(ref.slug)}/postings/${ref.jobId}`);
      const j = mapSmartRecruiters(p, { slug: ref.slug, name: "", domain: null });
      return { description: j.description ?? "", jobType: j.jobType };
    },
  },
};

/** Fill in missing descriptions (matching + autofill need them). A 404/410 page = the job is gone: closed. */
export async function describeJobs() {
  const j = schema.jobs;
  const out = { described: 0, closed: 0, failed: 0 };
  for (const [source, rd] of Object.entries(READERS)) {
    const rows = await db
      .select({ id: j.id, url: j.url, externalId: j.externalId, title: j.title })
      .from(j)
      .where(sql`${j.source} = ${source} and not ${j.closed} and ${j.description} = '' and coalesce(${j.checkedAt}, 'epoch') < now() - interval '1 day'`)
      .orderBy(sql`${j.firstSeenAt} desc`)
      .limit(rd.perRun);
    for (const [i, r] of rows.entries()) {
      if (i) await new Promise((ok) => setTimeout(ok, rd.gapMs));
      try {
        const d = await rd.read(r);
        // The description often names the job type the listing didn't.
        const type = d.jobType && d.jobType !== "unknown" ? d.jobType : guessJobType(r.title, d.description);
        await db
          .update(j)
          .set({ checkedAt: sql`now()`, description: d.description, jobType: sql`case when ${j.jobType} = 'unknown' then ${type} else ${j.jobType} end`, ...(d.applyUrl ? { applyUrl: sql`coalesce(${j.applyUrl}, ${d.applyUrl})`, ats: sql`coalesce(${j.ats}, ${guessAts(d.applyUrl) ?? "other"})` } : {}) })
          .where(eq(j.id, r.id));
        if (d.description) out.described++;
        else out.failed++;
      } catch (err) {
        const status = err instanceof HttpError ? err.status : 0;
        await db.update(j).set({ checkedAt: sql`now()`, ...(status === 404 || status === 410 ? { closed: true } : {}) }).where(eq(j.id, r.id));
        if (status === 404 || status === 410) out.closed++;
        else out.failed++;
        if (status === 429 || status === 999 || status === 403) break; // pushing back: leave this board for the next run
      }
    }
  }
  return out;
}

export const describeJob: JobDef = {
  id: "describe",
  title: "Fill in missing job descriptions (LinkedIn, Breezy, SmartRecruiters Pakistan search)",
  schedule: "*/10 * * * *",
  async run() {
    const r = await describeJobs();
    const n = r.described + r.closed + r.failed;
    return { processed: n, succeeded: r.described + r.closed, failed: r.failed, message: `${r.described} described, ${r.closed} gone (closed), ${r.failed} couldn't be read` };
  },
};
