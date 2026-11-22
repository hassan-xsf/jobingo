/**
 * Login sessions. Cookie = "<userId>.<expiry>.<hmac(APP_SECRET)>". Web Crypto only, so it runs in middleware (Edge).
 * Basic on purpose: username + password, one signed cookie, no session table.
 */

export const SESSION_COOKIE = "jobingo_session";
export const SESSION_DAYS = 90;

async function hmac(message: string): Promise<string> {
  const secret = process.env.APP_SECRET ?? "";
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export async function signSession(userId: number, now = Date.now()): Promise<string> {
  const payload = `${userId}.${now + SESSION_DAYS * 86_400_000}`;
  return `${payload}.${await hmac(payload)}`;
}

/** The user id in a valid, unexpired token, else null. */
export async function verifySession(token: string | undefined, now = Date.now()): Promise<number | null> {
  if (!process.env.APP_SECRET) return null;
  const parts = token?.split(".") ?? [];
  if (parts.length !== 3 || !(Number(parts[1]) > now)) return null;
  const id = Number(parts[0]);
  if (!Number.isInteger(id) || id <= 0) return null;
  return safeEqual(await hmac(`${parts[0]}.${parts[1]}`), parts[2]) ? id : null;
}
