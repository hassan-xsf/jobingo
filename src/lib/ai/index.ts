import type { z } from "zod";
import { and, eq, gte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { decrypt, sha256 } from "@/lib/crypto";
import { env } from "@/lib/env";
import { getSetting } from "@/lib/settings";

/**
 * Bring-your-own-key AI. Token discipline is the point:
 *  1. Callers try rules / the answer bank first and only call AI for what's left.
 *  2. Identical prompts hit ai_cache (no call).
 *  3. Every call is logged to ai_usage and stops at the user's dailyTokenBudget.
 *  4. tier "fast" (default) uses the cheap model; "smart" only for writing.
 *  5. Callers batch: one call for many fields / many jobs, never one per item.
 * Every call is best effort: returns null on any failure, callers keep their rule-based result.
 */

export type AiTask = "parse_cv" | "rerank_jobs" | "answer_fields" | "write_email" | "write_cover_note" | "label_fields" | "test";

/** Everything but anthropic speaks the OpenAI chat API. Models are defaults; users can override them per key. */
export const AI_PROVIDERS = {
  openai: { name: "OpenAI", baseUrl: "https://api.openai.com/v1", fast: "gpt-5-mini", smart: "gpt-5", needsKey: true, keyUrl: "https://platform.openai.com/api-keys" },
  anthropic: { name: "Anthropic", baseUrl: "https://api.anthropic.com/v1", fast: "claude-haiku-5-5", smart: "claude-sonnet-5-5", needsKey: true, keyUrl: "https://console.anthropic.com/settings/keys" },
  gemini: { name: "Google Gemini (free tier)", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", fast: "gemini-2.5-flash", smart: "gemini-2.5-pro", needsKey: true, keyUrl: "https://aistudio.google.com/apikey" },
  openrouter: { name: "OpenRouter (many models, some free)", baseUrl: "https://openrouter.ai/api/v1", fast: "openai/gpt-5-mini", smart: "anthropic/claude-sonnet-5-5", needsKey: true, keyUrl: "https://openrouter.ai/keys" },
  groq: { name: "Groq (free tier)", baseUrl: "https://api.groq.com/openai/v1", fast: "openai/gpt-oss-20b", smart: "openai/gpt-oss-120b", needsKey: true, keyUrl: "https://console.groq.com/keys" },
  cerebras: { name: "Cerebras (free tier)", baseUrl: "https://api.cerebras.ai/v1", fast: "llama3.1-8b", smart: "gpt-oss-120b", needsKey: true, keyUrl: "https://cloud.cerebras.ai/" },
  mistral: { name: "Mistral (free tier)", baseUrl: "https://api.mistral.ai/v1", fast: "mistral-small-latest", smart: "mistral-large-latest", needsKey: true, keyUrl: "https://console.mistral.ai/api-keys" },
  deepseek: { name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", fast: "deepseek-chat", smart: "deepseek-chat", needsKey: true, keyUrl: "https://platform.deepseek.com/api_keys" },
  xai: { name: "xAI Grok", baseUrl: "https://api.x.ai/v1", fast: "grok-3-mini", smart: "grok-4", needsKey: true, keyUrl: "https://console.x.ai/" },
  together: { name: "Together AI", baseUrl: "https://api.together.xyz/v1", fast: "meta-llama/Llama-3.3-70B-Instruct-Turbo", smart: "deepseek-ai/DeepSeek-V3", needsKey: true, keyUrl: "https://api.together.ai/settings/api-keys" },
  fireworks: { name: "Fireworks AI", baseUrl: "https://api.fireworks.ai/inference/v1", fast: "accounts/fireworks/models/llama-v3p3-70b-instruct", smart: "accounts/fireworks/models/deepseek-v3", needsKey: true, keyUrl: "https://fireworks.ai/account/api-keys" },
  nvidia: { name: "NVIDIA NIM (free credits)", baseUrl: "https://integrate.api.nvidia.com/v1", fast: "meta/llama-3.3-70b-instruct", smart: "meta/llama-3.3-70b-instruct", needsKey: true, keyUrl: "https://build.nvidia.com/" },
  huggingface: { name: "Hugging Face (free tier)", baseUrl: "https://router.huggingface.co/v1", fast: "openai/gpt-oss-20b", smart: "openai/gpt-oss-120b", needsKey: true, keyUrl: "https://huggingface.co/settings/tokens" },
  cohere: { name: "Cohere", baseUrl: "https://api.cohere.ai/compatibility/v1", fast: "command-r7b-12-2024", smart: "command-a-03-2025", needsKey: true, keyUrl: "https://dashboard.cohere.com/api-keys" },
  ollama: { name: "Ollama (local)", baseUrl: "http://localhost:11434/v1", fast: "llama3.2", smart: "llama3.2", needsKey: false, keyUrl: "" },
  lmstudio: { name: "LM Studio (local)", baseUrl: "http://localhost:1234/v1", fast: "local-model", smart: "local-model", needsKey: false, keyUrl: "" },
  custom: { name: "Custom (OpenAI-compatible)", baseUrl: "", fast: "", smart: "", needsKey: false, keyUrl: "" },
} as const;
export type AiProviderId = keyof typeof AI_PROVIDERS;

interface AskOptions<T> {
  userId: number;
  task: AiTask;
  system: string;
  user: string;
  tier?: "fast" | "smart";
  maxTokens?: number;
  temperature?: number;
  /** Returned instead of a model call when AI_MOCK=true (tests). */
  mock?: () => T | null;
  /** false = skip ai_cache (e.g. creative writing you want fresh). Default true. */
  cache?: boolean;
}

export interface ResolvedKey {
  provider: AiProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
}

/** The user's default key (or first one), with the model for `tier`. Null = user has no AI configured. */
export async function resolveKey(userId: number, tier: "fast" | "smart" = "fast"): Promise<ResolvedKey | null> {
  const rows = await db.select().from(schema.aiKeys).where(eq(schema.aiKeys.userId, userId));
  const row = rows.find((r) => r.isDefault) ?? rows[0];
  if (!row) return null;
  const p = AI_PROVIDERS[row.provider as AiProviderId] ?? AI_PROVIDERS.custom;
  return {
    provider: (row.provider in AI_PROVIDERS ? row.provider : "custom") as AiProviderId,
    baseUrl: (row.baseUrl || p.baseUrl).replace(/\/+$/, ""),
    apiKey: row.keyEnc ? decrypt(row.keyEnc) : "",
    model: (tier === "smart" ? row.smartModel || row.fastModel : row.fastModel) || p.fast,
  };
}

export async function aiAvailable(userId: number): Promise<boolean> {
  return env.AI_MOCK || (await resolveKey(userId)) !== null;
}

/** Tokens used today (UTC) by this user. */
export async function tokensToday(userId: number): Promise<number> {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const [r] = await db
    .select({ n: sql<number>`coalesce(sum(${schema.aiUsage.inputTokens} + ${schema.aiUsage.outputTokens}), 0)::int` })
    .from(schema.aiUsage)
    .where(and(eq(schema.aiUsage.userId, userId), gte(schema.aiUsage.createdAt, start)));
  return r?.n ?? 0;
}

/** Ask for JSON validated by `schema`. One retry with the validation error. Null on failure. */
export async function askJson<T>(opts: AskOptions<T> & { schema: z.ZodType<T> }): Promise<T | null> {
  if (env.AI_MOCK) return opts.mock?.() ?? null;
  const system = `${opts.system}\n\nReply with a single JSON object only. No prose, no code fences.`;
  let user = opts.user;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const raw = await complete({ ...opts, system, user, json: true, cache: attempt === 1 && opts.cache !== false });
    if (raw === null) return null;
    const parsed = opts.schema.safeParse(extractJson(raw));
    if (parsed.success) return parsed.data;
    user = `${opts.user}\n\nYour previous reply:\n${raw.slice(0, 2000)}\n\nIt didn't match the required shape: ${parsed.error.message.slice(0, 400)}. Reply again with corrected JSON only.`;
  }
  return null;
}

export async function askText(opts: AskOptions<string>): Promise<string | null> {
  if (env.AI_MOCK) return opts.mock?.() ?? null;
  return (await complete({ ...opts, json: false, cache: opts.cache !== false }))?.trim() || null;
}

/** Throws on failure; used by the "Test key" button so the user sees the real error. */
export async function testKey(key: ResolvedKey): Promise<string> {
  const r = await callProvider(key, "Reply with the single word: ok", "ping", 10, 0, false);
  return r.text;
}

async function complete(
  o: AskOptions<unknown> & { json: boolean; cache: boolean },
): Promise<string | null> {
  try {
    const key = await resolveKey(o.userId, o.tier ?? "fast");
    if (!key) return null;
    const hash = sha256(JSON.stringify([key.model, o.system, o.user, o.json]));
    if (o.cache) {
      const [hit] = await db.select().from(schema.aiCache).where(eq(schema.aiCache.hash, hash));
      if (hit) {
        await logUsage(o.userId, o.task, key, 0, 0, true, true);
        return hit.response;
      }
    }
    const { dailyTokenBudget } = await getSetting(o.userId, "ai");
    if (dailyTokenBudget > 0 && (await tokensToday(o.userId)) >= dailyTokenBudget) {
      console.warn(`[ai] ${o.task}: user ${o.userId} hit daily token budget`);
      return null;
    }
    const r = await callProvider(key, o.system, o.user, o.maxTokens ?? 800, o.temperature ?? 0.2, o.json);
    await logUsage(o.userId, o.task, key, r.inputTokens, r.outputTokens, false, true);
    if (o.cache) await db.insert(schema.aiCache).values({ hash, userId: o.userId, task: o.task, response: r.text }).onConflictDoNothing();
    return r.text;
  } catch (err) {
    console.warn(`[ai] ${o.task} failed: ${err instanceof Error ? err.message : String(err)}`);
    const key = await resolveKey(o.userId, o.tier ?? "fast").catch(() => null);
    if (key) await logUsage(o.userId, o.task, key, 0, 0, false, false).catch(() => {});
    return null;
  }
}

async function logUsage(userId: number, task: string, key: ResolvedKey, input: number, output: number, cached: boolean, ok: boolean) {
  await db.insert(schema.aiUsage).values({ userId, task, provider: key.provider, model: key.model, inputTokens: input, outputTokens: output, cached, ok });
}

/** ~4 chars per token; used when a provider doesn't report usage. */
const estimate = (s: string) => Math.ceil(s.length / 4);
/** Extra completion tokens for hidden reasoning. A cap, not a spend: non-thinking models stop when done. */
const THINKING_HEADROOM = 2048;

async function callProvider(
  key: ResolvedKey,
  system: string,
  user: string,
  maxTokens: number,
  temperature: number,
  json: boolean,
): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const signal = AbortSignal.timeout(90_000);
  if (key.provider === "anthropic") {
    const res = await fetch(`${key.baseUrl}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key.apiKey, "anthropic-version": "2023-06-01" },
      // System prompt is cached by Anthropic across calls with the same prefix.
      body: JSON.stringify({
        model: key.model,
        max_tokens: maxTokens,
        temperature,
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: user }],
      }),
      signal,
    });
    const body = (await res.json().catch(() => ({}))) as {
      content?: { type: string; text?: string }[];
      usage?: { input_tokens?: number; output_tokens?: number };
      error?: { message?: string };
    };
    if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}: ${body.error?.message ?? "error"}`);
    const text = (body.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
    return { text, inputTokens: body.usage?.input_tokens ?? estimate(system + user), outputTokens: body.usage?.output_tokens ?? estimate(text) };
  }
  if (!key.baseUrl) throw new Error("No base URL configured for this key");
  // Thinking models (gpt-5*, gemini-2.5+, gpt-oss) spend the cap on hidden reasoning first; without headroom the reply comes back empty.
  const cap = maxTokens + THINKING_HEADROOM;
  const send = () =>
    fetch(`${key.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(key.apiKey ? { authorization: `Bearer ${key.apiKey}` } : {}) },
      body: JSON.stringify({
        model: key.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        // Reasoning models (gpt-5*) reject max_tokens/temperature; max_completion_tokens is accepted widely.
        ...(key.provider === "openai" ? { max_completion_tokens: cap } : { max_tokens: cap, temperature }),
        ...(json ? { response_format: { type: "json_object" } } : {}),
      }),
      signal,
    });
  let res = await send();
  // Some OpenAI-compatible hosts reject response_format; the prompt already asks for JSON and extractJson copes.
  if (json && res.status === 400 && /response_format|json_object|json mode/i.test(await res.clone().text())) {
    json = false;
    res = await send();
  }
  // Free tiers rate-limit per minute: one short wait and retry beats dropping the whole AI step.
  if (res.status === 429) {
    const wait = Math.min(Number(res.headers.get("retry-after")) || 10, 20);
    await new Promise((r) => setTimeout(r, wait * 1000));
    res = await send();
  }
  const raw = (await res.json().catch(() => ({}))) as unknown;
  // Gemini's OpenAI-compatible endpoint wraps errors in an array.
  const body = (Array.isArray(raw) ? raw[0] ?? {} : raw) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
    error?: { message?: string } | string;
    message?: string;
    detail?: unknown;
  };
  if (!res.ok) {
    const why = typeof body.error === "string" ? body.error : body.error?.message ?? body.message ?? (body.detail ? JSON.stringify(body.detail) : JSON.stringify(raw));
    throw new Error(`HTTP ${res.status}: ${why.slice(0, 300)}`);
  }
  const text = body.choices?.[0]?.message?.content;
  if (typeof text !== "string") throw new Error("Response had no choices[0].message.content");
  return { text, inputTokens: body.usage?.prompt_tokens ?? estimate(system + user), outputTokens: body.usage?.completion_tokens ?? estimate(text) };
}

/** First JSON object in a reply, tolerating code fences and chatter. */
export function extractJson(raw: string): unknown {
  const unfenced = raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "");
  try {
    return JSON.parse(unfenced);
  } catch {
    const start = unfenced.indexOf("{");
    const end = unfenced.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(unfenced.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}
