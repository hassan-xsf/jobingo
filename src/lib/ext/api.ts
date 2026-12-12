import * as cheerio from "cheerio";
import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { askJson } from "@/lib/ai";
import { lookupAnswers, saveAnswer } from "@/lib/answers";
import { pickOption, type Bundle } from "@/lib/apply/match";
import { getSetting } from "@/lib/settings";
import { getSearch, ingestSearch, STALE_MS } from "@/lib/discover";
import { matchNewJobs } from "@/lib/discover/crawl";
import type { Board } from "@/lib/sources/ats-common";
import { dbBoards } from "@/lib/sources/ats-boards-db";
import { linkUserJobs, upsertJobs } from "@/lib/sources/store";
import type { RawJob } from "@/lib/sources/types";

/** Logic behind /api/ext/*. Plain functions so they can be tested without Next. */

export async function getBundle(userId: number) {
  const [p] = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, userId));
  const answers = await db
    .select({ question: schema.answers.question, answer: schema.answers.answer })
    .from(schema.answers)
    .where(eq(schema.answers.userId, userId));
  const cvs = await db
    .select({ id: schema.cvs.id, label: schema.cvs.label, targetRoles: schema.cvs.targetRoles, filename: schema.cvs.filename, isDefault: schema.cvs.isDefault })
    .from(schema.cvs)
    .where(eq(schema.cvs.userId, userId))
    .orderBy(desc(schema.cvs.isDefault), desc(schema.cvs.createdAt));
  const bundle: Bundle = {
    profile: {
      fullName: p?.fullName ?? "",
      email: p?.email ?? "",
      phone: p?.phone ?? "",
      location: p?.location ?? "",
      headline: p?.headline ?? "",
      summary: p?.summary ?? "",
      links: p?.links ?? {},
      skills: p?.skills ?? [],
    },
    facts: p?.facts ?? {},
    answers: Object.fromEntries(answers.map((a) => [a.question, a.answer])),
  };
  return { ...bundle, cvs };
}

export async function getCvFile(userId: number, cvId: number) {
  const [cv] = await db
    .select({ filename: schema.cvs.filename, mime: schema.cvs.mime, content: schema.cvs.content })
    .from(schema.cvs)
    .where(and(eq(schema.cvs.id, cvId), eq(schema.cvs.userId, userId)));
  return cv ?? null;
}

// ── Answering unknown questions ──────────────────────────────────────────────

export const answerInput = z.object({
  questions: z
    .array(z.object({ question: z.string().trim().min(1).max(1000), type: z.string().max(40).default("text"), options: z.array(z.string().max(300)).max(200).optional() }))
    .max(60),
  job: z.object({ title: z.string().max(300).default(""), company: z.string().max(200).default(""), description: z.string().max(20_000).default("") }).optional(),
  /** Extension setting "Ask AI for new questions" off: answer bank only. */
  noAi: z.boolean().optional(),
});

const aiAnswers = z.object({ answers: z.array(z.object({ i: z.number().int(), answer: z.string() })) });

/**
 * Answer bank first; everything left goes to ONE fast-tier AI call. Option questions are snapped to a real option
 * (pickOption) so the model can't invent one. AI answers are saved with source "ai" for next time.
 */
export async function answerQuestions(userId: number, input: z.infer<typeof answerInput>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const qs = [...new Map(input.questions.map((q) => [q.question, q])).values()];
  const bank = await lookupAnswers(userId, qs.map((q) => q.question));
  const todo: typeof qs = [];
  for (const q of qs) {
    const saved = bank.get(q.question);
    const value = saved && q.options?.length ? pickOption(saved, q.options) : saved;
    if (value) out[q.question] = value;
    else todo.push(q);
  }
  if (!todo.length || input.noAi || !(await getSetting(userId, "ai")).useAiForUnknownFields) return out;

  const { facts, profile } = await getBundle(userId);
  const [cv] = await db.select({ text: schema.cvs.text }).from(schema.cvs).where(eq(schema.cvs.userId, userId)).orderBy(desc(schema.cvs.isDefault)).limit(1);
  const job = input.job;
  const res = await askJson({
    userId,
    task: "answer_fields",
    system:
      "You fill job application questions for the candidate described below, in first person, truthfully, using only the facts given. " +
      "Short questions get short answers (a word, a number, a date). Open questions get 2-4 specific sentences. " +
      "If a question has options, answer with one option text exactly. If the facts don't say, choose the safest honest answer " +
      '(for demographic questions: the "decline to answer" option). Never invent employers, degrees or numbers.\n\n' +
      `Candidate: ${profile.fullName}, ${profile.headline}. Location: ${profile.location}. Skills: ${(profile.skills ?? []).slice(0, 40).join(", ")}.\n` +
      `Facts: ${JSON.stringify(facts)}\nSummary: ${(profile.summary ?? "").slice(0, 600)}\nCV excerpt: ${(cv?.text ?? "").slice(0, 2500)}`,
    user:
      (job ? `Job: ${job.title} at ${job.company}\n${job.description.slice(0, 1500)}\n\n` : "") +
      `Questions:\n${todo.map((q, i) => `${i}. ${q.question}${q.options?.length ? ` [options: ${q.options.slice(0, 30).join(" | ")}]` : ""}`).join("\n")}\n\n` +
      'Reply {"answers":[{"i":0,"answer":"..."}]}',
    schema: aiAnswers,
    maxTokens: 300 + todo.length * 120,
    mock: () => ({ answers: todo.map((q, i) => ({ i, answer: q.options?.find((o) => !/^(select|choose|--)/i.test(o)) ?? "mock answer" })) }),
  });
  for (const a of res?.answers ?? []) {
    const q = todo[a.i];
    if (!q || !a.answer.trim()) continue;
    const value = q.options?.length ? pickOption(a.answer, q.options) : a.answer.trim();
    if (!value) continue;
    out[q.question] = value;
    await saveAnswer(userId, q.question, value, "ai");
  }
  return out;
}

export const answersInput = z.object({
  pairs: z.array(z.object({ question: z.string().trim().min(1).max(1000), answer: z.string().trim().min(1).max(5000) })).max(100),
});

/** What the user actually submitted becomes their own answer (wins over AI ones). */
export async function saveUserAnswers(userId: number, pairs: z.infer<typeof answersInput>["pairs"]) {
  for (const p of pairs) await saveAnswer(userId, p.question, p.answer, "user");
  return pairs.length;
}

// ── Applications ─────────────────────────────────────────────────────────────

const httpUrl = z
  .string()
  .max(2000)
  .url()
  .refine((u) => /^https?:\/\//i.test(u), "http(s) only");

export const applicationInput = z.object({
  url: httpUrl,
  title: z.string().max(300).default(""),
  company: z.string().max(200).default(""),
  status: z.enum(["filled", "submitted", "failed", "skipped"]).default("submitted"),
  cvId: z.number().int().nullable().optional(),
  fields: z.array(z.object({ label: z.string().max(500), value: z.string().max(5000), source: z.string().max(20) })).max(200).default([]),
});

/** URL without query/hash/trailing slash, and without /apply, so the apply page matches its job page. */
export const urlKey = (u: string) => u.split(/[?#]/)[0].replace(/\/(apply|application)\/?$/i, "").replace(/\/+$/, "").toLowerCase();

export async function recordApplication(userId: number, input: z.infer<typeof applicationInput>) {
  const key = urlKey(input.url);
  // Only jobs this user can see: shared ones, or their own private (#u) copy. Never another user's private row.
  // The user's linked job wins over an unlinked shared one with the same URL.
  const [job] = await db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(
      and(
        or(sql`lower(rtrim(split_part(${schema.jobs.url}, '?', 1), '/')) = ${key}`, sql`lower(regexp_replace(rtrim(split_part(${schema.jobs.applyUrl}, '?', 1), '/'), '/(apply|application)$', '', 'i')) = ${key}`),
        or(sql`position('#u' in ${schema.jobs.fingerprint}) = 0`, sql`${schema.jobs.fingerprint} like ${`%#u${userId}`}`),
      ),
    )
    .orderBy(sql`exists (select 1 from ${schema.userJobs} uj where uj."userId" = ${userId} and uj."jobId" = ${schema.jobs.id}) desc`, schema.jobs.id)
    .limit(1);
  let cvId = input.cvId ?? null;
  if (cvId && !(await getCvFile(userId, cvId))) cvId = null;
  const [app] = await db
    .insert(schema.applications)
    .values({ userId, jobId: job?.id ?? null, cvId, method: "extension", status: input.status, url: input.url, fields: input.fields })
    .returning({ id: schema.applications.id });
  if (job && input.status === "submitted") {
    await linkUserJobs(userId, null, [job.id]);
    await db
      .update(schema.userJobs)
      .set({ status: "applied", appliedAt: new Date(), updatedAt: new Date(), ...(cvId ? { cvId } : {}) })
      .where(and(eq(schema.userJobs.userId, userId), eq(schema.userJobs.jobId, job.id)));
  }
  return { id: app.id, jobId: job?.id ?? null };
}

export const queueResultInput = z.object({
  jobId: z.number().int().positive(),
  outcome: z.enum(["applied", "attention"]),
  reason: z.string().max(300).default(""),
});

/** What Auto apply all did with a job: applied, or parked under "Needs attention" with the reason. Only the user's own, still-open jobs change. */
export async function recordQueueResult(userId: number, input: z.infer<typeof queueResultInput>) {
  const uj = schema.userJobs;
  const mine = and(eq(uj.userId, userId), eq(uj.jobId, input.jobId));
  if (input.outcome === "applied") {
    await db.update(uj).set({ status: "applied", appliedAt: new Date(), updatedAt: new Date() }).where(and(mine, sql`${uj.status} in ('new','saved','applying','attention')`));
  } else {
    const note = `Auto apply: ${input.reason || "needs you"}`;
    await db
      .update(uj)
      .set({ status: "attention", notes: sql`case when ${uj.notes} = '' then ${note} else ${uj.notes} || E'
' || ${note} end`, updatedAt: new Date() })
      .where(and(mine, sql`${uj.status} in ('new','saved','applying')`));
  }
  return { ok: true };
}

/**
 * Top matches the user hasn't applied to, for the extension to open and fill in the user's own browser
 * (no server browser load, and it looks like a real person because it is one).
 */
export async function applyQueue(userId: number, n: number) {
  const { minScore } = await getSetting(userId, "apply");
  const fit = sql<number>`greatest(coalesce(${schema.userJobs.aiScore}, 0), ${schema.userJobs.score})`;
  return db
    .select({ jobId: schema.jobs.id, url: sql<string>`coalesce(${schema.jobs.applyUrl}, ${schema.jobs.url})`, title: schema.jobs.title, company: schema.jobs.company, score: fit })
    .from(schema.userJobs)
    .innerJoin(schema.jobs, eq(schema.jobs.id, schema.userJobs.jobId))
    .where(
      and(
        eq(schema.userJobs.userId, userId),
        sql`${schema.userJobs.status} in ('new', 'saved')`,
        eq(schema.jobs.closed, false),
        sql`${fit} >= ${minScore}`,
        sql`not exists (select 1 from ${schema.applications} a where a."userId" = ${userId} and a."jobId" = ${schema.jobs.id} and a.status in ('submitted', 'filled'))`,
      ),
    )
    .orderBy(desc(fit))
    .limit(Math.min(Math.max(n, 1), 50));
}

// ── Discovery in the user's browser ─────────────────────────────────────────
// The extension fetches LinkedIn, Indeed and the ATS boards from the user's own machine and IP, then posts
// the raw jobs here. The server only stores and scores them.

const BOARD_ATS = ["greenhouse", "lever", "ashby", "smartrecruiters", "workable", "breezy", "recruitee", "workday", "bamboohr", "teamtailor", "zoho"];

/** Searches due for this user (or all active ones), plus the company boards to fetch. */
export async function discoverTasks(userId: number, all: boolean) {
  const s = schema.searches;
  const searches = await db
    .select({ id: s.id, name: s.name, keywords: s.keywords, location: s.location, remoteOnly: s.remoteOnly, jobType: s.jobType, maxAgeDays: s.maxAgeDays, sources: s.sources })
    .from(s)
    .where(and(eq(s.userId, userId), eq(s.active, true), all ? undefined : or(isNull(s.lastRunAt), lt(s.lastRunAt, new Date(Date.now() - STALE_MS)))));
  const boards: Record<string, Board[]> = {};
  if (searches.length) for (const ats of BOARD_ATS) boards[ats] = await dbBoards(ats);
  return { searches, boards };
}

const rawJobInput = z.object({
  source: z.string().min(1).max(40),
  externalId: z.string().max(300).nullish(),
  url: httpUrl,
  applyUrl: httpUrl.nullish(),
  title: z.string().min(1).max(300),
  company: z.string().min(1).max(200),
  companyDomain: z.string().max(253).nullish(),
  location: z.string().max(300).nullish(),
  remote: z.boolean().optional(),
  jobType: z.enum(["internship", "fulltime", "parttime", "contract", "unknown"]).optional(),
  description: z.string().max(20_000).optional(),
  salary: z.string().max(200).nullish(),
  ats: z.string().max(40).nullish(),
  postedAt: z.coerce.date().nullish(),
});
export const discoverInput = z.object({
  searchId: z.number().int(),
  // One malformed scrape is dropped, not allowed to 400 the whole run.
  jobs: z
    .array(z.unknown())
    .max(5000)
    .transform((a) => a.flatMap((j) => { const r = rawJobInput.safeParse(j); return r.success ? [r.data] : []; })),
  bySource: z.record(z.string().max(40), z.number().int().min(0)).default({}),
  failed: z.record(z.string().max(40), z.string().max(300)).default({}),
});

export async function ingestDiscovery(userId: number, input: z.infer<typeof discoverInput>) {
  const search = await getSearch(userId, input.searchId);
  const r = await ingestSearch(userId, search, input.jobs, input.bySource, input.failed, { trusted: false });
  return { found: r.found, newJobs: r.newJobs, summary: r.summary };
}

/** Boards the extension polls for their newest jobs on its own (blocked for the server): Indeed Pakistan. */
export const LATEST_SOURCES = ["indeed"];
export const latestInput = z.object({ jobs: discoverInput.shape.jobs });

/**
 * Newest jobs a browser read from a board the server can't reach. Like the server crawler: store, then hand the new
 * shared ones to every user's matching searches. Untrusted: only on-board https links join the shared pool (store.ts).
 */
export async function ingestLatest(userId: number, input: z.infer<typeof latestInput>) {
  const rows = await upsertJobs(input.jobs.filter((j) => LATEST_SOURCES.includes(j.source)), { untrustedFrom: userId });
  const fresh = rows.filter((r) => r.isNew && !r.fingerprint.includes("#u")).map((r) => r.id);
  return { found: rows.length, newJobs: fresh.length, linked: await matchNewJobs(fresh) };
}

// ── Capturing a job from the page the user is on ────────────────────────────

export const captureInput = z.object({
  url: httpUrl,
  /** Raw <script type="application/ld+json"> contents. */
  jsonld: z.array(z.string().max(200_000)).max(20).default([]),
  /** Optional page HTML (JSON-LD is pulled out of it). */
  html: z.string().max(3_000_000).optional(),
  /** DOM-scraped fallback from the content script. */
  meta: z
    .object({ title: z.string().max(300).default(""), company: z.string().max(200).default(""), location: z.string().max(200).default(""), description: z.string().max(20_000).default("") })
    .optional(),
});

const textOf = (html: string) => cheerio.load(`<div>${html}</div>`)("div").first().text().replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim();

const EMPLOYMENT: Record<string, string> = { INTERN: "internship", FULL_TIME: "fulltime", PART_TIME: "parttime", CONTRACTOR: "contract", TEMPORARY: "contract" };

export function atsFromUrl(url: string): string {
  const h = new URL(url).hostname;
  if (/greenhouse\.io$/.test(h)) return "greenhouse";
  if (/lever\.co$/.test(h)) return "lever";
  if (/ashbyhq\.com$/.test(h)) return "ashby";
  if (/myworkdayjobs\.com$/.test(h)) return "workday";
  if (/smartrecruiters\.com$/.test(h)) return "smartrecruiters";
  if (/indeed\.com$/.test(h)) return "indeed";
  if (/linkedin\.com$/.test(h)) return "linkedin";
  if (/workable\.com$/.test(h)) return "workable";
  return "other";
}

/** First JobPosting in a list of JSON-LD blobs (handles @graph and arrays). */
export function jobFromJsonLd(blobs: string[], url: string): RawJob | null {
  const stack: unknown[] = [];
  for (const b of blobs) {
    try {
      stack.push(JSON.parse(b));
    } catch {
      // ignore broken blobs
    }
  }
  while (stack.length) {
    const o = stack.shift() as Record<string, unknown> | null;
    if (!o || typeof o !== "object") continue;
    if (Array.isArray(o)) {
      stack.push(...o);
      continue;
    }
    if (Array.isArray(o["@graph"])) stack.push(...(o["@graph"] as unknown[]));
    const type = o["@type"];
    if (!(type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting")))) continue;
    const org = (o.hiringOrganization ?? {}) as Record<string, unknown>;
    const locs = ([] as unknown[]).concat(o.jobLocation ?? []) as { address?: Record<string, unknown> }[];
    const location = locs
      .map((l) => {
        const a = l?.address ?? {};
        const country = typeof a.addressCountry === "object" ? (a.addressCountry as { name?: string })?.name : a.addressCountry;
        return [a.addressLocality, a.addressRegion, country].filter((x) => typeof x === "string" && x).join(", ");
      })
      .filter(Boolean)
      .join(" / ");
    const remote = o.jobLocationType === "TELECOMMUTE" || /remote/i.test(location);
    const emp = ([] as unknown[]).concat(o.employmentType ?? []).map(String);
    const site = typeof org.sameAs === "string" ? org.sameAs : typeof org.url === "string" ? org.url : null;
    let domain: string | null = null;
    try {
      domain = site ? new URL(site).hostname.replace(/^www\./, "") : null;
    } catch {
      domain = null;
    }
    const salary = o.baseSalary as { currency?: string; value?: { minValue?: number; maxValue?: number; value?: number; unitText?: string } } | undefined;
    const posted = typeof o.datePosted === "string" ? new Date(o.datePosted) : null;
    const title = String(o.title ?? "").trim();
    const company = String(org.name ?? "").trim();
    if (!title || !company) continue;
    return {
      source: "extension",
      url,
      applyUrl: url,
      title: textOf(title),
      company: textOf(company),
      companyDomain: domain && !/linkedin|indeed|greenhouse|lever|ashby|workday/.test(domain) ? domain : null,
      location: location || (remote ? "Remote" : ""),
      remote,
      jobType: emp.map((e) => EMPLOYMENT[e]).find(Boolean) ?? "unknown",
      description: typeof o.description === "string" ? textOf(o.description) : "",
      salary: salary?.value
        ? `${salary.currency ?? ""} ${salary.value.minValue ?? salary.value.value ?? ""}${salary.value.maxValue ? `-${salary.value.maxValue}` : ""} ${salary.value.unitText ?? ""}`.trim()
        : null,
      ats: atsFromUrl(url),
      postedAt: posted && !Number.isNaN(posted.getTime()) ? posted : null,
    };
  }
  return null;
}

export async function captureJob(userId: number, input: z.infer<typeof captureInput>) {
  const blobs = [...input.jsonld];
  if (input.html) {
    const $ = cheerio.load(input.html);
    $('script[type="application/ld+json"]').each((_, el) => {
      blobs.push($(el).text());
    });
  }
  let raw = jobFromJsonLd(blobs, input.url);
  if (!raw && input.meta?.title && input.meta.company) {
    raw = {
      source: "extension",
      url: input.url,
      applyUrl: input.url,
      title: input.meta.title,
      company: input.meta.company,
      location: input.meta.location,
      description: input.meta.description,
      ats: atsFromUrl(input.url),
    };
  }
  if (!raw) return null;
  const [row] = await upsertJobs([raw], { untrustedFrom: userId });
  if (!row) return null;
  await linkUserJobs(userId, null, [row.id]);
  // Saving from the page = the user is interested; never downgrade an applied/interview job.
  await db
    .update(schema.userJobs)
    .set({ status: "saved", updatedAt: new Date() })
    .where(and(eq(schema.userJobs.userId, userId), eq(schema.userJobs.jobId, row.id), eq(schema.userJobs.status, "new")));
  return { jobId: row.id, isNew: row.isNew, title: raw.title, company: raw.company };
}
