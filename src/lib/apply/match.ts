/**
 * Pure field matching shared by the extension (bundled by esbuild) and server-side auto-apply (A9).
 * No node / DOM imports.
 */

export type FieldKey =
  | "firstName" | "lastName" | "fullName" | "email" | "phone" | "location" | "city" | "country"
  | "linkedin" | "github" | "portfolio" | "website" | "currentCompany" | "currentTitle" | "salary"
  | "workAuthorization" | "needsSponsorship" | "noticePeriod" | "startDate" | "relocate" | "yearsExperience"
  | "education" | "university" | "graduationDate" | "gender" | "ethnicity" | "veteran" | "disability"
  | "pronouns" | "coverLetter" | "resume" | "howDidYouHear";

export interface FieldInfo {
  label?: string | null;
  name?: string | null;
  id?: string | null;
  placeholder?: string | null;
  type?: string | null;
  autocomplete?: string | null;
  options?: string[];
}

export interface BundleProfile {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  headline?: string;
  summary?: string;
  links: Record<string, string>;
  skills?: string[];
}

export interface Bundle {
  profile: BundleProfile;
  /** Free-form facts (profiles.facts): workAuthorization, needsSponsorship, salary, ... keyed by FieldKey or any text. */
  facts: Record<string, string>;
  /** Answer bank: original question -> answer. */
  answers: Record<string, string>;
}

const AUTOCOMPLETE: Record<string, FieldKey> = {
  "given-name": "firstName",
  "family-name": "lastName",
  name: "fullName",
  email: "email",
  tel: "phone",
  "tel-national": "phone",
  "address-level2": "city",
  country: "country",
  "country-name": "country",
  "organization": "currentCompany",
  "organization-title": "currentTitle",
  url: "website",
};

/** Order matters: specific before generic (e.g. sponsorship before work authorization, "first name" before "name"). */
const RULES: [FieldKey, RegExp][] = [
  ["resume", /\b(resume|résumé|cv)\b(?!.*cover)/],
  ["coverLetter", /cover ?letter/],
  ["needsSponsorship", /sponsor|visa (status|support)|h-?1b/],
  ["workAuthorization", /(legally )?(authori[sz]ed|eligible|right) to work|work (authori[sz]ation|permit|eligibility)/],
  ["firstName", /first[ _-]?name|given[ _-]?name|fname|\bforename/],
  ["lastName", /last[ _-]?name|family[ _-]?name|surname|lname/],
  ["email", /e-?mail/],
  ["phone", /phone|mobile|\btel\b|telephone|cell/],
  ["linkedin", /linked ?in/],
  ["github", /git ?hub/],
  ["portfolio", /portfolio|dribbble|behance/],
  ["pronouns", /pronoun/],
  ["gender", /gender|\bsex\b|sexual orientation|lgbt|transgender/],
  ["ethnicity", /ethnic|race|racial|hispanic|latino/],
  ["veteran", /veteran|military/],
  ["disability", /disab/],
  ["howDidYouHear", /how did you (hear|find|learn)|where did you (hear|find)|referr?al source|source of application/],
  ["salary", /salary|compensation|pay (expectation|range)|desired pay|expected (pay|ctc)|\bctc\b/],
  ["noticePeriod", /notice period/],
  ["startDate", /start date|earliest (start|date|available)|when can you start|availability to start|date available/],
  ["relocate", /relocat/],
  ["yearsExperience", /years? (of )?(professional |relevant |work )?experience|how many years/],
  ["graduationDate", /graduat(ion|e) (date|year)|expected graduation|year of graduation|grad(uation)? year/],
  ["university", /university|college|school|institution/],
  ["education", /degree|education|highest level/],
  ["currentCompany", /current (company|employer)|company name|employer|organi[sz]ation/],
  ["currentTitle", /current (title|role|position)|job title/],
  ["website", /website|personal (site|url)|\burl\b|blog/],
  ["country", /\bcountry\b/],
  ["city", /\bcity\b|town/],
  ["location", /location|address|where (are you|do you) (based|live|located)|current residence/],
  ["fullName", /full[ _-]?name|^name\b|your name|legal name|^name$/],
];

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim();

export function classifyField(f: FieldInfo): FieldKey | null {
  // "section-x shipping given-name" → last token is the field.
  const ac = (f.autocomplete ?? "").toLowerCase().trim().split(/\s+/).pop() ?? "";
  if (ac && ac !== "off" && ac !== "on") {
    const k = AUTOCOMPLETE[ac];
    if (k) return k;
  }
  if (f.type === "email") return "email";
  if (f.type === "tel") return "phone";
  if (f.type === "file") {
    const t = norm(`${f.label} ${f.name} ${f.id}`);
    return /cover/.test(t) ? "coverLetter" : "resume";
  }
  // Label is the strongest signal; fall back to name/id/placeholder only if the label says nothing.
  for (const text of [norm(f.label), norm(`${f.name} ${f.id}`), norm(f.placeholder)]) {
    if (!text) continue;
    for (const [key, re] of RULES) if (re.test(text)) return key;
  }
  return null;
}

const splitName = (full: string) => {
  const parts = full.trim().split(/\s+/);
  return { first: parts[0] ?? "", last: parts.length > 1 ? parts.slice(1).join(" ") : "" };
};

/** Value for a field from profile → facts. Null = unknown (caller then tries answer bank / AI). */
export function valueFor(key: FieldKey, b: Bundle): string | null {
  const p = b.profile;
  const f = b.facts ?? {};
  const fact = (...names: string[]) => {
    for (const n of names) {
      const hit = Object.entries(f).find(([k]) => norm(k).replace(/ /g, "") === n.toLowerCase());
      if (hit && hit[1]?.trim()) return hit[1].trim();
    }
    return null;
  };
  const link = (...names: string[]) => {
    for (const n of names) if (p.links?.[n]?.trim()) return p.links[n].trim();
    return null;
  };
  const nonEmpty = (s: string | undefined | null) => (s && s.trim() ? s.trim() : null);
  switch (key) {
    case "fullName": return nonEmpty(p.fullName);
    case "firstName": return nonEmpty(fact("firstName") ?? splitName(p.fullName).first);
    case "lastName": return nonEmpty(fact("lastName") ?? splitName(p.fullName).last);
    case "email": return nonEmpty(p.email);
    case "phone": return nonEmpty(p.phone);
    case "location": return nonEmpty(p.location);
    case "city": return fact("city") ?? nonEmpty(p.location.split(",")[0]);
    case "country": return fact("country") ?? (p.location.includes(",") ? nonEmpty(p.location.split(",").pop()) : null);
    case "linkedin": return link("linkedin");
    case "github": return link("github");
    case "portfolio": return link("portfolio", "website");
    case "website": return link("website", "portfolio", "github");
    case "resume": return null;
    default: return fact(key);
  }
}

const YES = /^(yes|y|true|i am|i do|i will|i have|authori[sz]ed)\b/;
const NO = /^(no|n|false|i am not|i do not|i don't|i will not|not)\b/;
const DECLINE = /decline|prefer not|don'?t wish|do not wish|not to (say|answer|disclose)|rather not|choose not/;

/** Best option for a value (select / radio). Exact → yes/no/decline semantics → containment → token overlap. */
export function pickOption(value: string, options: string[]): string | null {
  const v = norm(value);
  if (!v || !options.length) return null;
  const opts = options.map((o) => ({ o, n: norm(o) })).filter((x) => x.n && !/^(select|choose|please select|--)/.test(x.n));
  const exact = opts.find((x) => x.n === v);
  if (exact) return exact.o;
  for (const re of [DECLINE, NO, YES]) {
    if (re.test(v)) {
      const hit = opts.find((x) => re.test(x.n) && (re !== YES || !DECLINE.test(x.n)) && (re !== NO || !DECLINE.test(x.n)));
      if (hit) return hit.o;
    }
  }
  const contains = opts.find((x) => x.n.includes(v) || v.includes(x.n));
  if (contains) return contains.o;
  const words = new Set(v.split(" ").filter((w) => w.length > 2));
  let best: { o: string; s: number } | null = null;
  for (const x of opts) {
    const s = x.n.split(" ").filter((w) => words.has(w)).length;
    if (s && (!best || s > best.s)) best = { o: x.o, s };
  }
  return best?.o ?? null;
}
