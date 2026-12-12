import { authed, HttpError, preflight, readJson } from "@/lib/ext/auth";
import { coverInput, coverLetter } from "@/lib/ext/api";

export const OPTIONS = preflight;

// POST /api/ext/cover-letter {job} → {text} (null when AI is off or unavailable).
export const POST = authed(async (req, userId) => {
  const body = coverInput.safeParse(await readJson(req));
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? "bad input");
  return { text: await coverLetter(userId, body.data.job) };
});
