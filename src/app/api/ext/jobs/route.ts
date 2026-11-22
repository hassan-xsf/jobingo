import { authed, HttpError, preflight } from "@/lib/ext/auth";
import { captureInput, captureJob } from "@/lib/ext/api";

export const OPTIONS = preflight;

export const POST = authed(async (req, userId) => {
  const body = captureInput.safeParse(await req.json().catch(() => null));
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? "bad input");
  const job = await captureJob(userId, body.data);
  if (!job) throw new HttpError(422, "No job posting found on this page");
  return job;
});
