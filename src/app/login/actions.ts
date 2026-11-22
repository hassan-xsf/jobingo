"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { checkCredentials, safeNext } from "@/lib/auth";
import { setSessionCookie } from "@/lib/auth-cookie";
import { SESSION_COOKIE } from "@/lib/session";

export async function login(form: FormData) {
  const next = safeNext(form.get("next"));
  const username = String(form.get("username") ?? "");
  const id = await checkCredentials(username, String(form.get("password") ?? ""));
  if (!id) redirect(`/login?error=1&u=${encodeURIComponent(username.slice(0, 32))}&next=${encodeURIComponent(next)}`);
  await setSessionCookie(id);
  redirect(next);
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
