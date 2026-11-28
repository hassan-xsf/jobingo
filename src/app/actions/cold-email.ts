import { env } from "@/lib/env";
import { fail, type ActionResult } from "./result";

/** Cold email is off (COLD_EMAIL=false): its actions refuse even when called directly, not just hidden in the UI. */
export const coldEmailOff = (): ActionResult | null => (env.COLD_EMAIL ? null : fail("Cold email is turned off on this server."));
