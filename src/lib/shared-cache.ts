import { and, eq, gt, lt } from "drizzle-orm";
import { db, schema } from "@/db";
import { cached } from "@/lib/cache";

const t = schema.fetchCache;

/**
 * cached() plus a Postgres layer, so the web app, the worker and any number of worker machines share one result.
 * Only for JSON values (Dates come back as strings). A DB error falls back to just fetching.
 */
export function sharedCached<T>(key: string, fn: () => Promise<T>, ttlMs: number): Promise<T> {
  return cached(
    key,
    async () => {
      const [row] = await db
        .select({ value: t.value })
        .from(t)
        .where(and(eq(t.key, key), gt(t.expiresAt, new Date())))
        .catch(() => []);
      if (row) return row.value as T;
      const value = await fn();
      const expiresAt = new Date(Date.now() + ttlMs);
      await db
        .insert(t)
        .values({ key, value, expiresAt })
        .onConflictDoUpdate({ target: t.key, set: { value, expiresAt } })
        .catch(() => {});
      if (Math.random() < 0.02) await db.delete(t).where(lt(t.expiresAt, new Date())).catch(() => {});
      return value;
    },
    ttlMs,
  );
}
