import { authed, preflight } from "@/lib/ext/auth";
import { applyQueue } from "@/lib/ext/api";

export const OPTIONS = preflight;

// GET /api/ext/queue?n=20 → top unapplied matches for the extension to open and fill.
export const GET = authed((req, userId) => applyQueue(userId, Number(new URL(req.url).searchParams.get("n")) || 20));
