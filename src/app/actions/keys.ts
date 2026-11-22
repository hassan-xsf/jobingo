"use server";

import { revalidatePath } from "next/cache";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { AI_PROVIDERS, testKey, type AiProviderId } from "@/lib/ai";
import { requireUserId } from "@/lib/current-user";
import { fail, ok, toFailure, zodMessage, type ActionResult } from "./result";

const providerIds = Object.keys(AI_PROVIDERS) as [AiProviderId, ...AiProviderId[]];

const keyInput = z.object({
  id: z.coerce.number().int().positive().optional(),
  provider: z.enum(providerIds),
  label: z.string().trim().max(60).default(""),
  apiKey: z.string().trim().max(500).default(""),
  baseUrl: z.union([z.literal(""), z.string().trim().url("Base URL must be a URL")]).default(""),
  fastModel: z.string().trim().min(1, "Fast model is required").max(120),
  smartModel: z.string().trim().max(120).default(""),
  isDefault: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
});

async function ownKey(userId: number, id: number) {
  const [row] = await db.select().from(schema.aiKeys).where(and(eq(schema.aiKeys.id, id), eq(schema.aiKeys.userId, userId)));
  return row ?? null;
}

async function makeDefault(userId: number, id: number) {
  await db.update(schema.aiKeys).set({ isDefault: false }).where(and(eq(schema.aiKeys.userId, userId), ne(schema.aiKeys.id, id)));
  await db.update(schema.aiKeys).set({ isDefault: true }).where(and(eq(schema.aiKeys.userId, userId), eq(schema.aiKeys.id, id)));
}

export async function saveKey(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const raw: Record<string, FormDataEntryValue> = Object.fromEntries(fd);
    if (raw.id === "") delete raw.id;
    const p = keyInput.safeParse(raw);
    if (!p.success) return fail(zodMessage(p.error));
    const v = p.data;
    const meta = AI_PROVIDERS[v.provider];
    if (v.provider === "custom" && !v.baseUrl) return fail("Custom providers need a base URL");
    const values = {
      provider: v.provider,
      label: v.label || meta.name,
      baseUrl: v.baseUrl || null,
      fastModel: v.fastModel,
      smartModel: v.smartModel || null,
    };
    let id = v.id;
    if (id) {
      if (!(await ownKey(userId, id))) return fail("Key not found");
      // Empty key field on edit keeps the stored key.
      await db
        .update(schema.aiKeys)
        .set({ ...values, ...(v.apiKey ? { keyEnc: encrypt(v.apiKey) } : {}) })
        .where(and(eq(schema.aiKeys.id, id), eq(schema.aiKeys.userId, userId)));
    } else {
      if (meta.needsKey && !v.apiKey) return fail(`${meta.name} needs an API key`);
      const existing = await db.select({ id: schema.aiKeys.id }).from(schema.aiKeys).where(eq(schema.aiKeys.userId, userId));
      const [row] = await db
        .insert(schema.aiKeys)
        .values({ userId, ...values, keyEnc: v.apiKey ? encrypt(v.apiKey) : null, isDefault: existing.length === 0 })
        .returning({ id: schema.aiKeys.id });
      id = row.id;
    }
    if (v.isDefault) await makeDefault(userId, id);
    revalidatePath("/keys");
    return ok(v.id ? "Key updated" : "Key added");
  } catch (err) {
    return toFailure(err);
  }
}

export async function testKeyAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const row = await ownKey(userId, Number(fd.get("id")));
    if (!row) return fail("Key not found");
    const meta = AI_PROVIDERS[row.provider as AiProviderId] ?? AI_PROVIDERS.custom;
    const reply = await testKey({
      provider: (row.provider in AI_PROVIDERS ? row.provider : "custom") as AiProviderId,
      baseUrl: (row.baseUrl || meta.baseUrl).replace(/\/+$/, ""),
      apiKey: row.keyEnc ? decrypt(row.keyEnc) : "",
      model: row.fastModel,
    });
    return ok(`Works. ${row.fastModel} replied: "${reply.trim().slice(0, 60)}"`);
  } catch (err) {
    return fail(`Test failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function setDefaultKey(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const id = Number(fd.get("id"));
    if (!(await ownKey(userId, id))) return fail("Key not found");
    await makeDefault(userId, id);
    revalidatePath("/keys");
    return ok("Default key set");
  } catch (err) {
    return toFailure(err);
  }
}

export async function deleteKey(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const row = await ownKey(userId, Number(fd.get("id")));
    if (!row) return fail("Key not found");
    await db.delete(schema.aiKeys).where(and(eq(schema.aiKeys.id, row.id), eq(schema.aiKeys.userId, userId)));
    // Keep a default if any keys remain.
    if (row.isDefault) {
      const [next] = await db.select({ id: schema.aiKeys.id }).from(schema.aiKeys).where(eq(schema.aiKeys.userId, userId)).limit(1);
      if (next) await makeDefault(userId, next.id);
    }
    revalidatePath("/keys");
    return ok("Key deleted");
  } catch (err) {
    return toFailure(err);
  }
}
