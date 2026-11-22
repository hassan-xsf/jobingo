import { authed, HttpError, preflight } from "@/lib/ext/auth";
import { answerInput, answerQuestions } from "@/lib/ext/api";

export const OPTIONS = preflight;

export const POST = authed(async (req, userId) => {
  const body = answerInput.safeParse(await req.json().catch(() => null));
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? "bad input");
  return { answers: await answerQuestions(userId, body.data) };
});
