import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { authed, preflight } from "@/lib/ext/auth";

export const OPTIONS = preflight;

export const GET = authed(async (_req, userId) => {
  const [u] = await db.select({ id: schema.users.id, username: schema.users.username }).from(schema.users).where(eq(schema.users.id, userId));
  return u;
});
