import { authed, preflight } from "@/lib/ext/auth";
import { getBundle } from "@/lib/ext/api";

export const OPTIONS = preflight;

export const GET = authed((_req, userId) => getBundle(userId));
