import { authed, HttpError, preflight, readJson } from "@/lib/ext/auth";
import { ingestLatest, latestInput } from "@/lib/ext/api";

export const OPTIONS = preflight;

// POST /api/ext/latest {jobs} → newest Indeed PK jobs the extension read on its own; stored and matched to every user's searches.
export const POST = authed(async (req, userId) => {
  const body = latestInput.safeParse(await readJson(req, 10_000_000));
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? "bad input");
  return ingestLatest(userId, body.data);
});
