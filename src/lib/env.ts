import "./load-env";

const bool = (v: string | undefined, d: boolean) => (v === undefined || v === "" ? d : v === "true" || v === "1");

export const env = {
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_URL: process.env.APP_URL || "http://localhost:3100",
  APP_SECRET: process.env.APP_SECRET ?? "",
  SEARXNG_URL: process.env.SEARXNG_URL ?? "",
  /** true = fill forms / render emails, never submit or send. */
  DRY_RUN: bool(process.env.DRY_RUN, true),
  PLAYWRIGHT_HEADLESS: bool(process.env.PLAYWRIGHT_HEADLESS, true),
  /** Tests / CI: AI calls return the task's mock instead of hitting a provider. */
  AI_MOCK: bool(process.env.AI_MOCK, false),
  /** Worker: users processed in parallel per job (each user's own work stays sequential). */
  WORKER_CONCURRENCY: Number(process.env.WORKER_CONCURRENCY) || 8,
  /** Worker: auto-apply browser tabs open at once (each ~150MB RAM). */
  APPLY_CONCURRENCY: Number(process.env.APPLY_CONCURRENCY) || 3,
  DB_POOL_MAX: Number(process.env.DB_POOL_MAX) || 20,
  /** Job sources the server itself may fetch (empty = all, "none" = only users' extensions discover). */
  /** Jobs older than this (and not seen for 14 days) are deleted nightly unless a user acted on them. */
  PRUNE_JOB_DAYS: Number(process.env.PRUNE_JOB_DAYS) || 45,
  /** Contacts finder + cold email (pages, worker jobs). Off until it's ready for everyone. */
  COLD_EMAIL: bool(process.env.COLD_EMAIL, false),
  /** http(s):// or socks5:// proxy for a second try when a board blocks the server's IP (prod: the VM's WARP). */
  FETCH_PROXY: process.env.FETCH_PROXY || null,
  /** Optional free Jooble partner API key (jooble.org/api/about): adds the server-only "jooble-api" source. */
  JOOBLE_API_KEY: process.env.JOOBLE_API_KEY ?? "",
  SERVER_SOURCES: (process.env.SERVER_SOURCES ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  /** Usernames that see the Runs page (background jobs for every user). Empty = nobody. */
  ADMIN_USERS: (process.env.ADMIN_USERS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
};
