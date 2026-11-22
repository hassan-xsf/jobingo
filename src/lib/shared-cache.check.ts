// Self-check against the real DB: npx tsx src/lib/shared-cache.check.ts
import assert from "node:assert/strict";
import { eq, like } from "drizzle-orm";

const { db, schema, sqlClient } = await import("@/db");
const { sharedCached } = await import("./shared-cache");

const k = `check:${Date.now()}`;
try {
  // miss → fetches and writes the row
  assert.deepEqual(await sharedCached(`${k}:a`, async () => ({ n: 1 }), 60_000), { n: 1 });
  const [row] = await db.select().from(schema.fetchCache).where(eq(schema.fetchCache.key, `${k}:a`));
  assert.deepEqual(row.value, { n: 1 });

  // another process wrote it → served from Postgres, fn never runs
  await db.insert(schema.fetchCache).values({ key: `${k}:b`, value: { n: 2 }, expiresAt: new Date(Date.now() + 60_000) });
  assert.deepEqual(await sharedCached(`${k}:b`, async () => assert.fail("should come from the DB"), 60_000), { n: 2 });

  // expired row → refetched
  await db.insert(schema.fetchCache).values({ key: `${k}:c`, value: { n: 0 }, expiresAt: new Date(Date.now() - 1000) });
  assert.deepEqual(await sharedCached(`${k}:c`, async () => ({ n: 3 }), 60_000), { n: 3 });
  console.log("shared-cache.check: ok");
} finally {
  await db.delete(schema.fetchCache).where(like(schema.fetchCache.key, `${k}:%`));
  await sqlClient.end();
}
