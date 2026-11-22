import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { hashPassword, verifyPassword } from "@/lib/crypto";

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_.-]{3,32}$/, "Username: 3-32 characters, letters, digits, _ . -");
export const passwordSchema = z.string().min(8, "Password: at least 8 characters").max(200);

/** Only same-site paths, so ?next= can't send people elsewhere. */
export function safeNext(next: unknown): string {
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

/** User id for valid credentials, else null. */
export async function checkCredentials(username: string, password: string): Promise<number | null> {
  const name = usernameSchema.safeParse(username);
  if (!name.success) return null;
  const [u] = await db.select().from(schema.users).where(eq(schema.users.username, name.data));
  // shortcut: no rate limit on attempts, add one before exposing the app publicly.
  return u && verifyPassword(password, u.passwordHash) ? u.id : null;
}

/** Creates user + empty profile. Returns the id, or an error message (e.g. username taken). */
export async function createUser(username: string, password: string): Promise<{ id: number } | { error: string }> {
  const name = usernameSchema.safeParse(username);
  if (!name.success) return { error: name.error.issues[0].message };
  const pw = passwordSchema.safeParse(password);
  if (!pw.success) return { error: pw.error.issues[0].message };
  return db.transaction(async (tx) => {
    const [u] = await tx
      .insert(schema.users)
      .values({ username: name.data, passwordHash: hashPassword(pw.data) })
      .onConflictDoNothing()
      .returning({ id: schema.users.id });
    if (!u) return { error: "That username is taken" };
    await tx.insert(schema.profiles).values({ userId: u.id }).onConflictDoNothing();
    return { id: u.id };
  });
}

export async function changePassword(userId: number, current: string, next: string): Promise<string | null> {
  const pw = passwordSchema.safeParse(next);
  if (!pw.success) return pw.error.issues[0].message;
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  if (!u || !verifyPassword(current, u.passwordHash)) return "Current password is wrong";
  await db.update(schema.users).set({ passwordHash: hashPassword(pw.data) }).where(eq(schema.users.id, userId));
  return null;
}
