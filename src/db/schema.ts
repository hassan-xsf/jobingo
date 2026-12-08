import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
const now = () => timestamp({ withTimezone: true }).notNull().defaultNow();

// ── Accounts ─────────────────────────────────────────────────────────────────

export const users = pgTable("users", {
  id: serial().primaryKey(),
  username: text().notNull().unique(),
  /** scrypt: "<saltHex>:<hashHex>" (src/lib/auth/password.ts) */
  passwordHash: text().notNull(),
  createdAt: now(),
});

/** Bearer tokens for the Chrome extension. Only the sha256 of the token is stored. */
export const apiTokens = pgTable("api_tokens", {
  id: serial().primaryKey(),
  userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text().notNull().unique(),
  label: text().notNull().default("extension"),
  lastUsedAt: timestamp({ withTimezone: true }),
  createdAt: now(),
});

/** Bring-your-own-key AI providers. `keyEnc` is AES-256-GCM (src/lib/crypto.ts). */
export const aiKeys = pgTable("ai_keys", {
  id: serial().primaryKey(),
  userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
  /** openai | anthropic | gemini | openrouter | groq | ollama | custom */
  provider: text().notNull(),
  label: text().notNull(),
  keyEnc: text(),
  /** Override for OpenAI-compatible endpoints (ollama, custom). */
  baseUrl: text(),
  /** Cheap model: classification, scoring, field labelling. */
  fastModel: text().notNull(),
  /** Better model: cover notes, cold emails. Falls back to fastModel. */
  smartModel: text(),
  isDefault: boolean().notNull().default(false),
  createdAt: now(),
});

/** Per-user key/value settings (src/lib/settings.ts holds the typed defaults). */
export const settings = pgTable(
  "settings",
  {
    userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
    key: text().notNull(),
    value: jsonb().notNull(),
    updatedAt: now(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

// ── Profile, CVs, answer bank ────────────────────────────────────────────────

export const profiles = pgTable("profiles", {
  userId: integer().primaryKey().references(() => users.id, { onDelete: "cascade" }),
  fullName: text().notNull().default(""),
  email: text().notNull().default(""),
  phone: text().notNull().default(""),
  location: text().notNull().default(""),
  headline: text().notNull().default(""),
  summary: text().notNull().default(""),
  /** { linkedin, github, portfolio, website, twitter } */
  links: jsonb().$type<Record<string, string>>().notNull().default({}),
  skills: text().array().notNull().default(sql`'{}'::text[]`),
  /** Free-form extra facts used for autofill: work auth, sponsorship, salary, notice, gender, etc. */
  facts: jsonb().$type<Record<string, string>>().notNull().default({}),
  updatedAt: now(),
});

/** User-provided CVs. A user keeps several, each aimed at a kind of role. */
export const cvs = pgTable(
  "cvs",
  {
    id: serial().primaryKey(),
    userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
    label: text().notNull(),
    /** What roles this CV is for, e.g. "backend, node, api". Drives CV picking. */
    targetRoles: text().notNull().default(""),
    filename: text().notNull(),
    mime: text().notNull(),
    content: bytea().notNull(),
    /** Extracted plain text. */
    text: text().notNull().default(""),
    /** Lowercased keywords extracted from text + targetRoles (no AI). */
    keywords: text().array().notNull().default(sql`'{}'::text[]`),
    isDefault: boolean().notNull().default(false),
    createdAt: now(),
  },
  (t) => [index().on(t.userId)],
);

/** Remembered answers to application questions. Reused before any AI call. */
export const answers = pgTable(
  "answers",
  {
    id: serial().primaryKey(),
    userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
    /** normalizeQuestion(question) (src/lib/answers.ts) */
    questionKey: text().notNull(),
    question: text().notNull(),
    answer: text().notNull(),
    /** user | ai | profile */
    source: text().notNull().default("user"),
    uses: integer().notNull().default(0),
    updatedAt: now(),
  },
  (t) => [uniqueIndex().on(t.userId, t.questionKey)],
);

// ── Jobs ─────────────────────────────────────────────────────────────────────

/** Saved searches the discover job runs repeatedly. */
export const searches = pgTable("searches", {
  id: serial().primaryKey(),
  userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text().notNull(),
  keywords: text().notNull(),
  location: text().notNull().default(""),
  remoteOnly: boolean().notNull().default(false),
  /** With a location: also keep remote jobs from anywhere ("Karachi or remote"). */
  includeRemote: boolean().notNull().default(true),
  /** any | none | junior | mid | senior: drops jobs above (or below) the user's experience. */
  experience: text().notNull().default("any"),
  /** any | internship | fulltime | parttime | contract */
  jobType: text().notNull().default("any"),
  /** Source ids from src/lib/sources (empty = all). */
  sources: text().array().notNull().default(sql`'{}'::text[]`),
  excludeKeywords: text().notNull().default(""),
  /** Only jobs posted within N days. */
  maxAgeDays: integer().notNull().default(14),
  active: boolean().notNull().default(true),
  lastRunAt: timestamp({ withTimezone: true }),
  lastResult: text(),
  /** Last time the server ran it (all its sources, or just the server-only ones after an extension run). */
  serverRunAt: timestamp({ withTimezone: true }),
  createdAt: now(),
});

/** Jobs are global (shared across users); per-user state lives in userJobs. */
export const jobs = pgTable(
  "jobs",
  {
    id: serial().primaryKey(),
    /** Source id, e.g. greenhouse | lever | ashby | linkedin | indeed | remotive | simplify | hn | search */
    source: text().notNull(),
    externalId: text(),
    /** dedupe key: fingerprint(company, title, location) (src/lib/sources/normalize.ts) */
    fingerprint: text().notNull().unique(),
    url: text().notNull(),
    applyUrl: text(),
    title: text().notNull(),
    company: text().notNull(),
    companyDomain: text(),
    location: text().notNull().default(""),
    remote: boolean().notNull().default(false),
    /** internship | fulltime | parttime | contract | unknown */
    jobType: text().notNull().default("unknown"),
    description: text().notNull().default(""),
    salary: text(),
    /** greenhouse | lever | ashby | workday | smartrecruiters | indeed | linkedin | other */
    ats: text(),
    postedAt: timestamp({ withTimezone: true }),
    firstSeenAt: now(),
    lastSeenAt: now(),
    closed: boolean().notNull().default(false),
    /** Last time the closed-job check opened its page (src/lib/pipeline/closed.ts). */
    checkedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.company), index().on(t.postedAt)],
);

export const userJobs = pgTable(
  "user_jobs",
  {
    userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
    jobId: integer().notNull().references(() => jobs.id, { onDelete: "cascade" }),
    searchId: integer().references(() => searches.id, { onDelete: "set null" }),
    /** 0-100 rule-based fit (free). */
    score: integer().notNull().default(0),
    /** 0-100 AI fit, only for jobs that passed the rule score. */
    aiScore: integer(),
    aiReason: text(),
    /** CV picked for this job. */
    cvId: integer().references(() => cvs.id, { onDelete: "set null" }),
    /** new | saved | applying | applied | interview | offer | rejected | hidden */
    status: text().notNull().default("new"),
    notes: text().notNull().default(""),
    appliedAt: timestamp({ withTimezone: true }),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.jobId] }), index().on(t.userId, t.status)],
);

/** Every application attempt (extension, auto-apply, manual). */
export const applications = pgTable(
  "applications",
  {
    id: serial().primaryKey(),
    userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
    jobId: integer().references(() => jobs.id, { onDelete: "set null" }),
    cvId: integer().references(() => cvs.id, { onDelete: "set null" }),
    /** extension | auto | manual */
    method: text().notNull(),
    /** filled | submitted | failed | skipped */
    status: text().notNull(),
    url: text(),
    /** [{ label, value, source: "profile"|"bank"|"ai" }] */
    fields: jsonb().$type<{ label: string; value: string; source: string }[]>().notNull().default([]),
    screenshot: text(),
    error: text(),
    dryRun: boolean().notNull().default(false),
    createdAt: now(),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

// ── Companies, contacts, cold email ──────────────────────────────────────────

export const companies = pgTable("companies", {
  id: serial().primaryKey(),
  name: text().notNull(),
  domain: text().unique(),
  careersUrl: text(),
  ats: text(),
  atsSlug: text(),
  /** e.g. "{first}.{last}" (src/lib/contacts/patterns.ts) */
  emailPattern: text(),
  mxOk: boolean(),
  /** Emails seen on the company site. */
  siteEmails: text().array().notNull().default(sql`'{}'::text[]`),
  updatedAt: now(),
});

export const contacts = pgTable(
  "contacts",
  {
    id: serial().primaryKey(),
    /** Contacts are private to the user who found them. */
    userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
    companyId: integer().references(() => companies.id, { onDelete: "cascade" }),
    name: text().notNull().default(""),
    title: text().notNull().default(""),
    linkedinUrl: text(),
    email: text(),
    /** verified | pattern | site | guess | invalid | unknown */
    emailStatus: text().notNull().default("unknown"),
    /** search | site | manual | github */
    source: text().notNull(),
    createdAt: now(),
  },
  (t) => [uniqueIndex().on(t.userId, t.companyId, t.name), index().on(t.userId)],
);

export const emails = pgTable(
  "emails",
  {
    id: serial().primaryKey(),
    userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
    contactId: integer().references(() => contacts.id, { onDelete: "set null" }),
    jobId: integer().references(() => jobs.id, { onDelete: "set null" }),
    cvId: integer().references(() => cvs.id, { onDelete: "set null" }),
    toEmail: text().notNull(),
    subject: text().notNull(),
    body: text().notNull(),
    /** draft | queued | sent | failed | replied | bounced | cancelled */
    status: text().notNull().default("draft"),
    /** ai | template */
    generatedBy: text().notNull().default("template"),
    messageId: text(),
    /** First email this one follows up on. */
    followUpOf: integer(),
    scheduledFor: timestamp({ withTimezone: true }),
    sentAt: timestamp({ withTimezone: true }),
    repliedAt: timestamp({ withTimezone: true }),
    error: text(),
    dryRun: boolean().notNull().default(false),
    createdAt: now(),
  },
  (t) => [index().on(t.userId, t.status), index().on(t.messageId)],
);

export const suppressions = pgTable(
  "suppressions",
  {
    userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
    /** email address or bare domain */
    value: text().notNull(),
    reason: text().notNull().default("manual"),
    createdAt: now(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.value] })],
);

// ── AI accounting ────────────────────────────────────────────────────────────

export const aiUsage = pgTable(
  "ai_usage",
  {
    id: serial().primaryKey(),
    userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
    task: text().notNull(),
    provider: text().notNull(),
    model: text().notNull(),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    cached: boolean().notNull().default(false),
    ok: boolean().notNull().default(true),
    createdAt: now(),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

/** Identical prompts are answered from here instead of calling the model again. */
export const aiCache = pgTable("ai_cache", {
  hash: text().primaryKey(),
  userId: integer().notNull().references(() => users.id, { onDelete: "cascade" }),
  task: text().notNull(),
  response: text().notNull(),
  createdAt: now(),
});

// ── Jobs runner ──────────────────────────────────────────────────────────────

export const jobRuns = pgTable(
  "job_runs",
  {
    id: serial().primaryKey(),
    job: text().notNull(),
    userId: integer(),
    /** running | success | partial | error | skipped */
    status: text().notNull(),
    processed: integer().notNull().default(0),
    succeeded: integer().notNull().default(0),
    failed: integer().notNull().default(0),
    message: text(),
    startedAt: now(),
    finishedAt: timestamp({ withTimezone: true }),
    durationMs: bigint({ mode: "number" }),
  },
  (t) => [index().on(t.job, t.startedAt)],
);

// ── Shared fetch cache (web + worker share public search results) ───────────

export const fetchCache = pgTable(
  "fetch_cache",
  {
    key: text().primaryKey(),
    value: jsonb().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [index().on(t.expiresAt)],
);
