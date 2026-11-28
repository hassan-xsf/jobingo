import { authed, HttpError, preflight, readJson } from "@/lib/ext/auth";
import { answersInput, saveUserAnswers } from "@/lib/ext/api";

export const OPTIONS = preflight;

export const POST = authed(async (req, userId) => {
  const body = answersInput.safeParse(await readJson(req));
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? "bad input");
  return { saved: await saveUserAnswers(userId, body.data.pairs) };
});
