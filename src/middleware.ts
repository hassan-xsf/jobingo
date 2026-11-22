import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/session";

/**
 * Everything needs the login cookie except the public paths below. The signed-in user id is passed on as
 * x-jobingo-user (any client-sent copy is dropped). Extension routes (/api/ext) check their own bearer token.
 * Edge runtime: no Node imports.
 */
const PUBLIC_PATHS = ["/login", "/register", "/api/ext", "/api/health", "/u"];

const isPublic = (p: string) => PUBLIC_PATHS.some((x) => p === x || p.startsWith(`${x}/`));

export async function middleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.delete("x-jobingo-user");
  const { pathname } = req.nextUrl;
  const userId = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  if (userId) headers.set("x-jobingo-user", String(userId));
  if (userId || isPublic(pathname)) return NextResponse.next({ request: { headers } });
  if (req.method !== "GET" || pathname.startsWith("/api/")) return new NextResponse("Sign in required", { status: 401 });
  const login = new URL("/login", process.env.APP_URL || req.url);
  login.searchParams.set("next", pathname + req.nextUrl.search);
  return NextResponse.redirect(login);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt).*)"] };
