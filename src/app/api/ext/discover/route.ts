import { authed, HttpError, preflight } from "@/lib/ext/auth";
import { discoverInput, discoverTasks, ingestDiscovery } from "@/lib/ext/api";

export const OPTIONS = preflight;

// GET /api/ext/discover[?all=1] → due searches + boards; the extension fetches them in the user's browser.
export const GET = authed((req, userId) => discoverTasks(userId, new URL(req.url).searchParams.get("all") === "1"));

// POST /api/ext/discover {searchId, jobs, bySource, failed} → store + score what the extension found.
export const POST = authed(async (req, userId) => {
  // shortcut: trusts content-length (a chunked upload skips it); put a body limit in the reverse proxy when public.
  if (Number(req.headers.get("content-length") ?? 0) > 12_000_000) throw new HttpError(413, "upload too large");
  const body = discoverInput.safeParse(await req.json().catch(() => null));
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? "bad input");
  return ingestDiscovery(userId, body.data);
});
