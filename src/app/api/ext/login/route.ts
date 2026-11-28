import { z } from "zod";
import { checkCredentials } from "@/lib/auth";
import { issueToken, json, preflight, readJson } from "@/lib/ext/auth";

export const OPTIONS = preflight;

const input = z.object({ username: z.string().max(64), password: z.string().max(200) });

export async function POST(req: Request) {
  const body = input.safeParse(await readJson(req, 10_000).catch(() => null));
  if (!body.success) return json(req, { error: "username and password required" }, 400);
  const userId = await checkCredentials(body.data.username, body.data.password);
  if (!userId) return json(req, { error: "Wrong username or password" }, 401);
  return json(req, { token: await issueToken(userId), username: body.data.username.trim().toLowerCase() });
}
