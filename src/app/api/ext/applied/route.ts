import { authed, HttpError, preflight } from "@/lib/ext/auth";
import { appliedBefore } from "@/lib/ext/api";

export const OPTIONS = preflight;

// GET /api/ext/applied?url=...&jobId=... → { jobId, appliedAt } so the extension can warn before applying twice.
export const GET = authed((req, userId) => {
  const q = new URL(req.url).searchParams;
  const url = q.get("url") ?? "";
  if (!/^https?:\/\//i.test(url)) throw new HttpError(400, "url required");
  return appliedBefore(userId, url.slice(0, 2000), Number(q.get("jobId")) || null);
});
