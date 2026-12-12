"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { deleteSearchAndJobs, dropMisfits, runSearch, seedFromIndex } from "@/lib/discover";
import { EXPERIENCE, type Experience } from "@/lib/scoring/rules";
import { SOURCES } from "@/lib/sources";
import { friendlyRunResult } from "@/lib/run-summary";
import { fail, ok, toFailure, zodMessage, type ActionResult } from "./result";

const SearchInput = z.object({
  name: z.string().trim().min(1, "required").max(120),
  keywords: z.string().trim().min(1, "required").max(300),
  location: z.string().trim().max(120).default(""),
  remoteOnly: z.boolean(),
  includeRemote: z.boolean(),
  experience: z.enum(Object.keys(EXPERIENCE) as [Experience, ...Experience[]]),
  jobType: z.enum(["any", "internship", "fulltime", "parttime", "contract"]),
  sources: z.array(z.string()).transform((a) => a.filter((s) => SOURCES.some((x) => x.id === s))),
  excludeKeywords: z.string().trim().max(500).default(""),
  maxAgeDays: z.coerce.number().int().min(1).max(90),
  active: z.boolean(),
});

function parse(fd: FormData) {
  return SearchInput.safeParse({
    name: fd.get("name"),
    keywords: fd.get("keywords"),
    location: fd.get("location") ?? "",
    // "remote" select: include (city or remote) | only | exclude (the city only).
    remoteOnly: fd.get("remote") === "only",
    includeRemote: fd.get("remote") !== "exclude",
    experience: fd.get("experience") ?? "any",
    jobType: fd.get("jobType") ?? "any",
    sources: fd.getAll("sources").map(String),
    excludeKeywords: fd.get("excludeKeywords") ?? "",
    maxAgeDays: fd.get("maxAgeDays") ?? 14,
    active: fd.get("active") === "on",
  });
}

export async function saveSearch(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const p = parse(fd);
    if (!p.success) return fail(zodMessage(p.error));
    const id = Number(fd.get("id"));
    if (id) {
      const res = await db
        .update(schema.searches)
        .set(p.data)
        .where(and(eq(schema.searches.id, id), eq(schema.searches.userId, userId)))
        .returning({ id: schema.searches.id });
      if (!res.length) return fail("Search not found");
      const dropped = await dropMisfits(userId, id);
      revalidatePath("/searches");
      revalidatePath("/jobs");
      return ok(dropped ? `Search updated; removed ${dropped} jobs that no longer fit` : "Search updated");
    }
    const [created] = await db.insert(schema.searches).values({ ...p.data, userId }).returning({ id: schema.searches.id });
    // Jobs Jobingo already has show up at once; the boards still run (Run now, the extension or the worker).
    const seeded = await seedFromIndex(userId, created.id).catch(() => null);
    revalidatePath("/searches");
    revalidatePath("/jobs");
    return ok(seeded?.newJobs ? `Search created: ${seeded.newJobs} matching jobs already in Jobingo. Hit Run now to search the boards too.` : "Search created. Hit Run now to fetch jobs.");
  } catch (err) {
    return toFailure(err);
  }
}

export async function deleteSearch(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const removed = await deleteSearchAndJobs(userId, Number(fd.get("id")), fd.get("dropJobs") === "on");
    revalidatePath("/searches");
    revalidatePath("/jobs");
    return ok(removed ? `Deleted; removed ${removed} jobs you hadn't touched` : "Deleted");
  } catch (err) {
    return toFailure(err);
  }
}

export async function toggleSearch(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    await db
      .update(schema.searches)
      .set({ active: fd.get("active") === "true" })
      .where(and(eq(schema.searches.id, Number(fd.get("id"))), eq(schema.searches.userId, userId)));
    revalidatePath("/searches");
    return ok();
  } catch (err) {
    return toFailure(err);
  }
}

export async function runSearchNow(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    // A page connected to the extension runs it in the browser (row-actions.tsx); here the server runs it now.
    // No queueing for the extension: background search is opt-in there, so a queued run might never happen.
    const r = await runSearch(userId, Number(fd.get("id")));
    revalidatePath("/searches");
    revalidatePath("/jobs");
    return ok(friendlyRunResult(r.summary, (id) => SOURCES.find((s) => s.id === id)?.name ?? id));
  } catch (err) {
    return toFailure(err);
  }
}
