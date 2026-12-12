"use server";

import { revalidatePath } from "next/cache";
import { currentUser, isAdmin } from "@/lib/current-user";
import { findJob } from "@/lib/pipeline/registry";
import { runJob } from "@/lib/pipeline/run-job";
import { fail, ok, toFailure, type ActionResult } from "./result";

export async function runNow(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const user = await currentUser();
    if (!isAdmin(user.username)) return fail("Admins only (ADMIN_USERS)");
    const userId = user.id;
    const def = findJob(String(fd.get("job") ?? ""));
    if (!def) return fail("Unknown job");
    const r = await runJob(def, { userId });
    revalidatePath("/runs");
    if (r.status === "skipped") return ok("Already running, skipped");
    const counts = `${r.processed} processed, ${r.succeeded} ok, ${r.failed} failed`;
    return r.status === "error" ? fail(`${def.title}: ${r.message ?? "error"} (${counts})`) : ok(`${def.title}: ${counts}${r.message ? `. ${r.message}` : ""}`);
  } catch (err) {
    return toFailure(err);
  }
}
