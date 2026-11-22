import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";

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
