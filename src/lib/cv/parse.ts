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
  return { fullName, email, phone, location: cvLocation(text), headline: "", summary: "", links: { linkedin, github, portfolio: "" }, skills: extractKeywords(text) };
}

// shortcut: Pakistan-first city list plus a few countries; widen both for other markets.
const PK_CITY = /\b(Karachi|Lahore|Islamabad|Rawalpindi|Faisalabad|Multan|Peshawar|Quetta|Hyderabad|Sialkot|Gujranwala|Bahawalpur|Sargodha|Abbottabad)\b/;
const CITY_COUNTRY = /\b([A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)?),\s*(Pakistan|India|Bangladesh|UAE|United Arab Emirates|Saudi Arabia|Qatar|USA|United States|UK|United Kingdom|Canada|Germany)\b/;

/** "City, Country" from the CV header (first 15 lines), or "" when none is stated. */
export function cvLocation(text: string): string {
  const head = text.split("\n").slice(0, 15).join("\n");
  const cc = head.match(CITY_COUNTRY);
  if (cc) return `${cc[1]}, ${cc[2]}`;
  const city = head.match(PK_CITY);
  return city ? `${city[1]}, Pakistan` : "";
}

const MON = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
const POINT = `(?:(${MON})[a-z]*\\.?,?\\s+|(\\d{1,2})[/.-])?((?:19|20)\\d{2})`;
const RANGE = new RegExp(`${POINT}\\s*(?:-|–|—|to|till|until)\\s*(?:${POINT}|(present|current|now|date|ongoing))`, "gi");
const CLAIM = /(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)(?:'|’)?\s+(?:of\s+)?(?:[\w-]+\s+){0,3}?experience/i;
const EDU_LINE = /\b(university|college|school|bachelor'?s?|master'?s?|b\.?sc?|m\.?sc?|b\.?s|m\.?s|phd|degree|matric|intermediate|f\.?sc|a-?levels?|o-?levels?|c?gpa)\b/i;
const EDU_HEAD = /^\W*(education|academics?|academic background|qualifications?)\W*$/i;
const OTHER_HEAD = /^\W*(experience|work experience|professional experience|employment|work history|projects?|skills|certifications?|summary|profile)\W*$/i;

/**
 * Years of work experience from a CV: the candidate's own "N years of experience", else the union of the date ranges
 * outside the education section ("Jan 2021 - Present", "2019 – 2022", "03/2020 - 06/2023"). Null when neither is found.
 */
export function cvYears(text: string, now = new Date()): number | null {
  const claim = text.match(CLAIM);
  if (claim) return Number(claim[1]);
  const month = (name: string | undefined, num: string | undefined, fallback: number) =>
    name ? MON.split("|").indexOf(name.slice(0, 3).toLowerCase()) : num && +num >= 1 && +num <= 12 ? +num - 1 : fallback;
  const spans: [number, number][] = [];
  let edu = false;
  for (const line of text.split("\n")) {
    if (EDU_HEAD.test(line)) edu = true;
    else if (OTHER_HEAD.test(line)) edu = false;
    if (edu || EDU_LINE.test(line)) continue;
    for (const m of line.matchAll(RANGE)) {
      const start = +m[3] * 12 + month(m[1], m[2], 0);
      const end = m[7] ? now.getFullYear() * 12 + now.getMonth() : +m[6] * 12 + month(m[4], m[5], 0);
      if (end > start && end <= now.getFullYear() * 12 + now.getMonth() + 1) spans.push([start, end]);
    }
  }
  if (!spans.length) return null;
  spans.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [s, e] = spans[0];
  for (const [a, b] of spans.slice(1)) {
    if (a <= e) e = Math.max(e, b);
    else {
      total += e - s;
      [s, e] = [a, b];
    }
  }
  total += e - s;
  return Math.round((total / 12) * 2) / 2; // nearest half year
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
        location: pick(ai.location, rules.location),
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
  // Years feed the search form's experience preselect and the scoring's "asks for N+ years" penalty.
  const facts = { ...((existing?.facts ?? {}) as Record<string, string>) };
  const years = facts.yearsExperience ? null : cvYears(cvText);
  if (years !== null) {
    next.facts = { ...facts, yearsExperience: String(years) };
    filled.push("facts.yearsExperience");
  }
  await db
    .insert(schema.profiles)
    .values({ userId, ...next })
    .onConflictDoUpdate({ target: schema.profiles.userId, set: { ...next, updatedAt: new Date() } });
  return { filled, usedAi };
}
