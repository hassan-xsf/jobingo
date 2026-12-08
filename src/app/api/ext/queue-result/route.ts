import { authed, HttpError, preflight, readJson } from "@/lib/ext/auth";
import { queueResultInput, recordQueueResult } from "@/lib/ext/api";

export const OPTIONS = preflight;

export const POST = authed(async (req, userId) => {
  const body = queueResultInput.safeParse(await readJson(req));
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? "bad input");
  return recordQueueResult(userId, body.data);
});
