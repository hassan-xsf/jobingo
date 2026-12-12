import { env } from "@/lib/env";
import { authed, preflight } from "@/lib/ext/auth";
import { getBundle } from "@/lib/ext/api";

export const OPTIONS = preflight;

// dryRun: Auto apply all stops before Submit while the server runs with DRY_RUN.
export const GET = authed(async (_req, userId) => ({ ...(await getBundle(userId)), dryRun: env.DRY_RUN }));
