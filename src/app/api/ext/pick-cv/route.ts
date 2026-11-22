import { z } from "zod";
import { pickCv } from "@/lib/cv/pick";
import { authed, HttpError, preflight } from "@/lib/ext/auth";

export const OPTIONS = preflight;

const input = z.object({ title: z.string().max(300).default(""), description: z.string().max(20_000).default("") });

export const POST = authed(async (req, userId) => {
  const body = input.safeParse(await req.json().catch(() => null));
  if (!body.success) throw new HttpError(400, "title/description expected");
  return { pick: await pickCv(userId, body.data) };
});
