import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { env } from "@/lib/env";

/** Admins (ADMIN_USERS) see Runs: background jobs across every user. */
export const isAdmin = (username: string) => env.ADMIN_USERS.includes(username);

/** Signed-in user id (set by middleware). Redirects to /login if missing. Server components / actions only. */
export async function requireUserId(): Promise<number> {
  const id = Number((await headers()).get("x-jobingo-user"));
  if (!Number.isInteger(id) || id <= 0) redirect("/login");
  return id;
}

export async function currentUser(): Promise<{ id: number; username: string }> {
  const id = await requireUserId();
  const [u] = await db.select({ id: schema.users.id, username: schema.users.username }).from(schema.users).where(eq(schema.users.id, id));
  if (!u) redirect("/login");
  return u;
}

/** The signed-in admin's id; anyone else gets a 404, so the page's existence isn't advertised. */
export async function requireAdmin(): Promise<number> {
  const u = await currentUser();
  if (!isAdmin(u.username)) notFound();
  return u.id;
}
