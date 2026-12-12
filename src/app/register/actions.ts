"use server";

import { redirect } from "next/navigation";
import { createUser } from "@/lib/auth";
import { setSessionCookie } from "@/lib/auth-cookie";

export async function register(form: FormData) {
  const password = String(form.get("password") ?? "");
  if (password !== String(form.get("confirm") ?? "")) redirect(`/register?error=${encodeURIComponent("Passwords don't match")}`);
  const r = await createUser(String(form.get("username") ?? ""), password);
  if ("error" in r) redirect(`/register?error=${encodeURIComponent(r.error)}`);
  await setSessionCookie(r.id);
  redirect("/welcome");
}
