import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";

/** Typed per-user settings with defaults. Add keys here; stored rows are merged over the defaults. */
export const SETTING_DEFAULTS = {
  ai: {
    /** Hard cap on tokens (input + output) per UTC day across every task. 0 = no cap. */
    dailyTokenBudget: 200_000,
    /** AI rerank only the top N rule-scored jobs per discover run. */
    rerankTopN: 15,
    /** Rule score a job needs before it is worth an AI call. */
    rerankMinScore: 45,
    tone: "friendly, concise, specific",
    useAiForEmails: true,
    useAiForUnknownFields: true,
  },
  email: {
    /** gmail | outlook | smtp */
    provider: "gmail",
    fromName: "",
    fromEmail: "",
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    smtpSecure: true,
    imapHost: "imap.gmail.com",
    imapPort: 993,
    /** Encrypted app password (src/lib/crypto.ts). */
    passwordEnc: "",
    dailyCap: 25,
    sendWindowStartHour: 9,
    sendWindowEndHour: 17,
    /** Min minutes between two sends. */
    minGapMinutes: 6,
    followUpAfterDays: 5,
    maxFollowUps: 1,
    signature: "",
    subjectTemplate: "{{role}} at {{company}}: {{fullName}}",
    bodyTemplate:
      "Hi {{firstName}},\n\nI came across the {{role}} opening at {{company}} and wanted to reach out directly. {{pitch}}\n\nI've attached my CV. Would you be open to a short chat?\n\nThanks,\n{{fullName}}\n{{links}}",
    followUpTemplate: "Hi {{firstName}},\n\nJust following up on my note about the {{role}} role at {{company}}. Happy to share more if useful.\n\nThanks,\n{{fullName}}",
  },
  apply: {
    /** Daily cap on auto-apply submissions. */
    dailyCap: 20,
    /** Only auto-apply to jobs with at least this fit score (aiScore if present, else score). */
    minScore: 70,
    autoApplyEnabled: false,
  },
  search: {
    /** Optional user-provided paid search keys. SearXNG (env) + DuckDuckGo are the free default. */
    serperKey: "",
    braveKey: "",
  },
};

export type Settings = typeof SETTING_DEFAULTS;
export type SettingKey = keyof Settings;

export async function getSetting<K extends SettingKey>(userId: number, key: K): Promise<Settings[K]> {
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(and(eq(schema.settings.userId, userId), eq(schema.settings.key, key)));
  return { ...SETTING_DEFAULTS[key], ...((row?.value as object) ?? {}) } as Settings[K];
}

export async function setSetting<K extends SettingKey>(userId: number, key: K, patch: Partial<Settings[K]>): Promise<Settings[K]> {
  const value = { ...(await getSetting(userId, key)), ...patch };
  await db
    .insert(schema.settings)
    .values({ userId, key, value })
    .onConflictDoUpdate({ target: [schema.settings.userId, schema.settings.key], set: { value, updatedAt: new Date() } });
  return value;
}
