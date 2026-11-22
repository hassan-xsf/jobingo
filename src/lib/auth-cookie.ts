import { cookies } from "next/headers";
import { SESSION_COOKIE, SESSION_DAYS, signSession } from "@/lib/session";

/** Not a server action on purpose: a "use server" export would let any client sign in as any user id. */
export async function setSessionCookie(userId: number) {
  (await cookies()).set(SESSION_COOKIE, await signSession(userId), {
    httpOnly: true,
    sameSite: "lax",
    secure: (process.env.APP_URL ?? "").startsWith("https://"),
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}
