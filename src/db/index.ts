import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { env } from "@/lib/env";
import * as schema from "./schema";

// Reuse one pool across Next.js hot reloads in dev.
const g = globalThis as unknown as { pg?: ReturnType<typeof postgres> };
const client =
  g.pg ??
  postgres(env.DATABASE_URL, {
    max: env.DB_POOL_MAX,
    connection: { statement_timeout: 120_000, idle_in_transaction_session_timeout: 120_000 },
  });
if (process.env.NODE_ENV !== "production") g.pg = client;

export const db = drizzle(client, { schema });
/** Raw postgres client (advisory locks, ad-hoc SQL). */
export const sqlClient = client;
export { schema };
