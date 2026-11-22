import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { aiAvailable, askJson } from "@/lib/ai";
import { extractKeywords } from "./keywords";

const parsedSchema = z.object({
  fullName: z.string().default(""),
  email: z.string().default(""),
  phone: z.string().default(""),
  location: z.string().default(""),
  headline: z.string().default(""),
  summary: z.string().default(""),
  links: z.object({ linkedin: z.string().default(""), github: z.string().default(""), portfolio: z.string().default("") }).partial().default({}),
  skills: z.array(z.string()).default([]),
});
export type ParsedCv = z.infer<typeof parsedSchema>;

/** Free regex pass: contact details and links. */
export function parseCvRules(text: string): ParsedCv {
  const email = text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i)?.[0] ?? "";
  const phone = text.match(/(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}/)?.[0]?.trim() ?? "";
  // PDFs wrap long links at a hyphen ("github.com/jane-⏎doe"); rejoin before matching.
  const unwrapped = text.replace(/-\n(?=[A-Za-z0-9])/g, "-");
  const url = (re: RegExp) => {
    const m = unwrapped.match(re)?.[0];
    return m ? (m.startsWith("http") ? m : `https://${m}`).replace(/[).,;]+$/, "") : "";
  };
  const linkedin = url(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9_%-]+\/?/i);
  const github = url(/(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9-]+/i);
  // First non-empty line is usually the name, if it looks like one.
  const first = text.split("\n").map((l) => l.replace(/^[#*\s]+|[*\s]+$/g, "")).find(Boolean) ?? "";
  const fullName = /^[A-Za-zÀ-ÿ'.-]+(?: [A-Za-zÀ-ÿ'.-]+){1,3}$/.test(first) && first.length <= 50 ? first : "";
  return { fullName, email, phone, location: "", headline: "", summary: "", links: { linkedin, github, portfolio: "" }, skills: extractKeywords(text) };
}

const SYSTEM =
  "You extract a candidate's profile from their CV text. Copy facts only; never invent. Use empty strings for anything missing. " +
  'Shape: {"fullName","email","phone","location" (city, country),"headline" (current/target title, <=80 chars),"summary" (2 sentences max, first person),"links":{"linkedin","github","portfolio"},"skills":[up to 30 short skill names]}';

/**
 * Fill the user's profile from a CV. Rules run first; one AI call (if the user has a key) fills the rest.
 * Only empty profile fields are written, so a user's own edits are never overwritten.
 */
export async function parseCvIntoProfile(userId: number, cvText: string): Promise<{ filled: string[]; usedAi: boolean }> {
  const rules = parseCvRules(cvText);
  let parsed: ParsedCv = rules;
  let usedAi = false;
  if (cvText.trim() && (await aiAvailable(userId))) {
    const ai = await askJson({
      userId,
      task: "parse_cv",
      tier: "fast",
      system: SYSTEM,
      user: cvText.slice(0, 12_000),
      maxTokens: 900,
      schema: parsedSchema,
      mock: () => ({ ...rules, headline: "Mock headline", summary: "Mock summary." }),
    });
    if (ai) {
      usedAi = true;
      const pick = (a: string | undefined, b: string) => (a?.trim() ? a.trim() : b);
      parsed = {
        fullName: pick(ai.fullName, rules.fullName),
        email: pick(rules.email, ai.email ?? ""),
        phone: pick(rules.phone, ai.phone ?? ""),
        location: ai.location ?? "",
        headline: ai.headline ?? "",
        summary: ai.summary ?? "",
        links: {
          linkedin: pick(rules.links.linkedin, ai.links.linkedin ?? ""),
          github: pick(rules.links.github, ai.links.github ?? ""),
          portfolio: ai.links.portfolio ?? "",
        },
        skills: [...new Set([...ai.skills.map((s) => s.trim()).filter(Boolean), ...rules.skills])].slice(0, 40),
      };
    }
  }

  const [existing] = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, userId));
  const filled: string[] = [];
  const cur = existing ?? { fullName: "", email: "", phone: "", location: "", headline: "", summary: "", links: {}, skills: [] as string[] };
  const next: Record<string, unknown> = {};
  for (const k of ["fullName", "email", "phone", "location", "headline", "summary"] as const) {
    if (!cur[k] && parsed[k]) {
      next[k] = parsed[k].slice(0, k === "summary" ? 1000 : 200);
      filled.push(k);
    }
  }
  const links = { ...(cur.links as Record<string, string>) };
  for (const [k, v] of Object.entries(parsed.links)) {
    if (v && !links[k]) {
      links[k] = v;
      filled.push(`links.${k}`);
    }
  }
  next.links = links;
  if (!cur.skills.length && parsed.skills.length) {
    next.skills = parsed.skills;
    filled.push("skills");
  }
  await db
    .insert(schema.profiles)
    .values({ userId, ...next })
    .onConflictDoUpdate({ target: schema.profiles.userId, set: { ...next, updatedAt: new Date() } });
  return { filled, usedAi };
}
