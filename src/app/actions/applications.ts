"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { removeScreenshots } from "@/lib/apply/screenshots";
import { linkUserJobs, upsertJobs } from "@/lib/sources/store";
import { fail, ok, toFailure, zodMessage, type ActionResult } from "./result";

const manualInput = z.object({
  url: z.string().trim().url("Enter the job's URL").max(2000),
  title: z.string().trim().min(1, "Title is required").max(300),
  company: z.string().trim().min(1, "Company is required").max(200),
});

/** "I applied somewhere else": tracks the job (deduped with what searches found) and logs a manual application. */
export async function logManualApplication(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const parsed = manualInput.safeParse({ url: fd.get("url"), title: fd.get("title"), company: fd.get("company") });
    if (!parsed.success) return fail(zodMessage(parsed.error));
    const { url, title, company } = parsed.data;
    const [job] = await upsertJobs([{ source: "manual", url, title, company }]);
    await linkUserJobs(userId, null, [job.id]);
    await db
      .update(schema.userJobs)
      .set({ status: "applied", appliedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(schema.userJobs.userId, userId), eq(schema.userJobs.jobId, job.id)));
    await db.insert(schema.applications).values({ userId, jobId: job.id, method: "manual", status: "submitted", url });
    revalidatePath("/applications");
    revalidatePath("/jobs");
    return ok(`Logged: ${title} at ${company}`);
  } catch (err) {
    return toFailure(err);
  }
}

export async function deleteApplication(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const id = Number(fd.get("id"));
    if (!Number.isInteger(id) || id <= 0) return fail("Bad id");
    const gone = await db
      .delete(schema.applications)
      .where(and(eq(schema.applications.id, id), eq(schema.applications.userId, userId)))
      .returning({ screenshot: schema.applications.screenshot });
    await removeScreenshots(gone.map((g) => g.screenshot));
    revalidatePath("/applications");
    return ok("Deleted");
  } catch (err) {
    return toFailure(err);
  }
}
