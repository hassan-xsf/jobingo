"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { changePassword } from "@/lib/auth";
import { requireUserId } from "@/lib/current-user";
import { setSetting } from "@/lib/settings";
import { fail, ok, toFailure, zodMessage, type ActionResult } from "./result";

const on = z.preprocess((v) => v === "on" || v === "true", z.boolean());
const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const aiInput = z.object({
  dailyTokenBudget: int(0, 100_000_000),
  rerankTopN: int(0, 200),
  rerankMinScore: int(0, 100),
  tone: z.string().trim().max(200),
  useAiForEmails: on,
  useAiForUnknownFields: on,
});

const applyInput = z.object({
  dailyCap: int(0, 500),
  minScore: int(0, 100),
  autoApplyEnabled: on,
});

const searchInput = z.object({
  serperKey: z.string().trim().max(200),
  braveKey: z.string().trim().max(200),
});

export async function saveAiSettings(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const p = aiInput.safeParse(Object.fromEntries(fd));
    if (!p.success) return fail(zodMessage(p.error));
    await setSetting(userId, "ai", p.data);
    revalidatePath("/settings");
    return ok("AI settings saved");
  } catch (err) {
    return toFailure(err);
  }
}

export async function saveApplySettings(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const p = applyInput.safeParse(Object.fromEntries(fd));
    if (!p.success) return fail(zodMessage(p.error));
    await setSetting(userId, "apply", p.data);
    revalidatePath("/settings");
    return ok("Apply settings saved");
  } catch (err) {
    return toFailure(err);
  }
}

export async function saveSearchSettings(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const p = searchInput.safeParse({ serperKey: fd.get("serperKey") ?? "", braveKey: fd.get("braveKey") ?? "" });
    if (!p.success) return fail(zodMessage(p.error));
    await setSetting(userId, "search", p.data);
    revalidatePath("/settings");
    return ok("Search settings saved");
  } catch (err) {
    return toFailure(err);
  }
}

export async function changePasswordAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const next = String(fd.get("next") ?? "");
    if (next !== String(fd.get("confirm") ?? "")) return fail("New passwords don't match");
    const error = await changePassword(userId, String(fd.get("current") ?? ""), next);
    return error ? fail(error) : ok("Password changed");
  } catch (err) {
    return toFailure(err);
  }
}
