import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { sha256 } from "@/lib/crypto";

/** New extension token for a user. Only its sha256 is stored. */
export async function issueToken(userId: number, label = "extension"): Promise<string> {
  const token = `jbg_${randomBytes(24).toString("base64url")}`;
  await db.insert(schema.apiTokens).values({ userId, tokenHash: sha256(token), label });
  return token;
}

/** User id for "Authorization: Bearer <token>", else null. */
export async function userFromToken(header: string | null): Promise<number | null> {
  const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return null;
  const [row] = await db
    .update(schema.apiTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(schema.apiTokens.tokenHash, sha256(token)))
    .returning({ userId: schema.apiTokens.userId });
  return row?.userId ?? null;
}

export const userFromRequest = (req: Request) => userFromToken(req.headers.get("authorization"));

/** Only the extension (and localhost tools) may call these routes cross-origin. Tokens, not cookies, so no credentials. */
function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allowed = origin.startsWith("chrome-extension://") || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return allowed
    ? {
        "access-control-allow-origin": origin,
        "access-control-allow-headers": "authorization, content-type",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-max-age": "600",
        vary: "origin",
      }
    : {};
}

export function json(req: Request, body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: corsHeaders(req) });
}

export const preflight = (req: Request) => new NextResponse(null, { status: 204, headers: corsHeaders(req) });

/** Wrap a handler: auth + CORS + error → JSON. */
export function authed(fn: (req: Request, userId: number, ctx: { params: Promise<Record<string, string>> }) => Promise<unknown>) {
  return async (req: Request, ctx: { params: Promise<Record<string, string>> }) => {
    const userId = await userFromRequest(req);
    if (!userId) return json(req, { error: "Sign in to Jobingo in the extension popup" }, 401);
    try {
      const out = await fn(req, userId, ctx);
      return out instanceof Response ? out : json(req, out);
    } catch (err) {
      if (err instanceof HttpError) return json(req, { error: err.message }, err.status);
      console.error("[ext]", err);
      return json(req, { error: err instanceof Error ? err.message : String(err) }, 500);
    }
  };
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * JSON body, at most `max` bytes counted as they stream in (content-length can lie or be missing with chunked uploads).
 * Too big → 413; not JSON → null (the caller's schema reports it).
 */
export async function readJson(req: Request, max = 1_000_000): Promise<unknown> {
  if (Number(req.headers.get("content-length") ?? 0) > max) throw new HttpError(413, "upload too large");
  const reader = req.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, "upload too large");
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}
