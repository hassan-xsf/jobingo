/**
 * Pure field matching shared by the extension (bundled by esbuild) and server-side auto-apply (A9).
 * No node / DOM imports.
 */

export type FieldKey =
  | "firstName" | "lastName" | "fullName" | "email" | "phone" | "phoneCountry" | "location" | "city" | "country"
  | "linkedin" | "github" | "portfolio" | "website" | "twitter" | "currentCompany" | "currentTitle" | "salary"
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
  /** Free-form facts (profiles.facts): workAuthCountries, needsSponsorship, salaryExpectation, ... (FACT_FIELDS keys) or any text. */
  facts: Record<string, string>;
  /** Answer bank: original question -> answer. */
  answers: Record<string, string>;
}

/** Self-ID questions: never sent to AI; without a saved fact they get "decline" (or are left to the user). */
export const DEMOGRAPHIC_KEYS: FieldKey[] = ["gender", "ethnicity", "veteran", "disability", "pronouns"];
/** Legal attestations and self-ID: answered from the profile or the user's own answers, never guessed by AI. */
export const NEVER_AI_KEYS: FieldKey[] = [...DEMOGRAPHIC_KEYS, "workAuthorization", "needsSponsorship"];
/** Link fields: a URL the profile doesn't have can't be made up. */
export const isLinkField = (label: string, key: FieldKey | null, type?: string | null) =>
  type === "url" || ["linkedin", "github", "portfolio", "website", "twitter"].includes(key ?? "") || /\b(url|link|website|portfolio|github|linkedin|twitter)\b/i.test(label);

const AUTOCOMPLETE: Record<string, FieldKey> = {
  "given-name": "firstName",
  "family-name": "lastName",
  name: "fullName",
  email: "email",
  tel: "phone",
  "tel-national": "phone",
  "tel-country-code": "phoneCountry",
  "address-level2": "city",
  country: "country",
  "country-name": "country",
  "organization": "currentCompany",
  "organization-title": "currentTitle",
  url: "website",
};

/** Questions about someone else (who referred you, an emergency contact) or that only you can say: never filled or guessed. */
const NOT_YOURS = /\breferr(ed|al|er|ing)\b.*\bname|\bname\b.*\breferr|who referred|employee.*\bname\b.*refer|pronunciation|pronounce|emergency contact/;
export const leaveAlone = (label: string) => NOT_YOURS.test(norm(label));
/** Self-ID, work authorization, links and questions about someone else: the user answers these, AI never guesses. */
export const neverAi = (label: string, key: FieldKey | null, type?: string | null) => (!!key && NEVER_AI_KEYS.includes(key)) || isLinkField(label, key, type) || leaveAlone(label);

/**
 * Order matters: specific before generic (e.g. sponsorship before work authorization, "first name" before "name").
 * A null key means "not a profile field" and stops the search (referral names, pronunciation, ...).
 */
const RULES: [FieldKey | null, RegExp][] = [
  [null, NOT_YOURS],
  ["resume", /\b(resume|résumé|cv)\b(?!.*cover)/],
  ["coverLetter", /cover ?letter/],
  ["needsSponsorship", /sponsor|visa (status|support)|h-?1b/],
  ["workAuthorization", /(legally )?(authori[sz]ed|eligible|right) to work|work (authori[sz]ation|permit|eligibility)/],
  ["phoneCountry", /(phone|dial(ing)?|calling) ?(country ?)?code|\bcountry ?code\b|phone country/],
  ["fullName", /preferred full name|full legal name|first (and|&) last name/],
  ["firstName", /first[ _-]?name|given[ _-]?name|fname|\bforename|preferred name/],
  ["lastName", /last[ _-]?name|family[ _-]?name|surname|lname/],
  ["email", /e-?mail/],
  ["phone", /phone|mobile|\btel\b|telephone|\bcell\b/],
  ["linkedin", /linked ?in/],
  ["github", /git ?hub/],
  ["twitter", /\btwitter\b|\bx\.com\b|^x( (profile|handle|url|username))?$/],
  ["portfolio", /portfolio|dribbble|behance/],
  ["pronouns", /pronoun/],
  ["gender", /gender|\bsex\b|sexual orientation|lgbt|transgender/],
  ["ethnicity", /ethnic|\brace\b|racial|hispanic|latino/],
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

/** Yes/no questions ("Have you worked for this employer?") are never a contact detail, whatever words they share. */
const YES_NO_QUESTION = /^(do|does|did|are|is|was|were|have|has|had|will|would|can|could|should)\b/;
const CONTACT_KEYS = new Set<FieldKey>(["firstName", "lastName", "fullName", "email", "phone", "phoneCountry", "location", "city", "country", "linkedin", "github", "portfolio", "website", "twitter", "currentCompany", "currentTitle", "university"]);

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
    const question = YES_NO_QUESTION.test(text);
    for (const [key, re] of RULES) {
      if (!re.test(text)) continue;
      if (key && question && CONTACT_KEYS.has(key)) continue;
      return key;
    }
  }
  return null;
}

/** First + last, ignoring middle initials ("Jane Q. Doe" → Jane / Doe). Middle names stay in the last name. */
const splitName = (full: string) => {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  const first = parts.shift() ?? "";
  return { first, last: parts.filter((p, i) => !(i < parts.length - 1 && /^[A-Za-z]\.?$/.test(p))).join(" ") };
};

// ── Countries (work authorization, sponsorship, country fields) ─────────────

/** Canonical name → [case-sensitive abbreviation, case-insensitive names]. */
// shortcut: the countries job forms ask about most; add a row when a question names one that's missing.
const COUNTRIES: [string, RegExp | null, RegExp][] = [
  ["United States", /(?<![A-Za-z])U\.?S\.?(A\.?)?(?![A-Za-z])/, /united states|\bamerica\b/i],
  ["United Kingdom", /(?<![A-Za-z])U\.?K\.?(?![A-Za-z])/, /united kingdom|great britain|\bbritain\b|\bengland\b|\bscotland\b|\bwales\b/i],
  ["European Union", /(?<![A-Za-z])(EU|EEA)(?![A-Za-z])/, /european union|european economic area/i],
  ["United Arab Emirates", /(?<![A-Za-z])UAE(?![A-Za-z])/, /united arab emirates|\bdubai\b|abu dhabi/i],
  ["Saudi Arabia", /(?<![A-Za-z])KSA(?![A-Za-z])/, /saudi/i],
  ["Canada", null, /\bcanad(a|ian)\b/i],
  ["Australia", null, /\baustralia/i],
  ["New Zealand", null, /new zealand/i],
  ["Germany", null, /\bgermany\b/i],
  ["France", null, /\bfrance\b/i],
  ["Netherlands", null, /netherlands|\bholland\b/i],
  ["Ireland", null, /\bireland\b/i],
  ["Spain", null, /\bspain\b/i],
  ["Italy", null, /\bitaly\b/i],
  ["Portugal", null, /\bportugal\b/i],
  ["Poland", null, /\bpoland\b/i],
  ["Sweden", null, /\bsweden\b/i],
  ["Switzerland", null, /switzerland/i],
  ["Pakistan", null, /pakistan/i],
  ["India", null, /\bindia\b/i],
  ["Bangladesh", null, /bangladesh/i],
  ["Qatar", null, /\bqatar\b/i],
  ["Singapore", null, /singapore/i],
  ["Japan", null, /\bjapan\b/i],
  ["Mexico", null, /\bmexico\b/i],
  ["Brazil", null, /\bbrazil\b/i],
];
/** Other spellings an option list may use for a country (pickOption). */
const COUNTRY_ALIASES: Record<string, string[]> = {
  "united states": ["us", "usa", "u.s.", "u.s.a.", "united states of america", "america"],
  "united kingdom": ["uk", "u.k.", "great britain", "britain", "england"],
  "united arab emirates": ["uae"],
  "saudi arabia": ["ksa"],
  netherlands: ["the netherlands", "holland"],
};

/** Canonical countries named in a text ("authorized to work in the U.S.?" → ["United States"]). */
export function countriesIn(text: string | null | undefined): string[] {
  const t = text ?? "";
  return COUNTRIES.filter(([, abbr, names]) => abbr?.test(t) || names.test(t)).map(([c]) => c);
}

/** The countries the user may work in without sponsorship: facts.workAuthCountries, else read out of the old free-text fact. */
export function authCountries(facts: Record<string, string>): string[] {
  const get = (k: string) => Object.entries(facts ?? {}).find(([n]) => n.toLowerCase() === k.toLowerCase())?.[1] ?? "";
  return countriesIn(get("workAuthCountries") || get("workAuthorization"));
}

/**
 * Yes/No for "authorized to work in X?" (sponsor=false) or "need sponsorship in X?" (sponsor=true), from the countries
 * the question names (else the job's location). Null when the question names none or mixes listed and unlisted ones.
 */
function authAnswer(facts: Record<string, string>, sponsor: boolean, label: string, jobLocation: string): string | null {
  const allowed = authCountries(facts);
  const asked = countriesIn(label).length ? countriesIn(label) : countriesIn(jobLocation);
  if (!allowed.length || !asked.length) return null;
  const inList = asked.filter((c) => allowed.includes(c)).length;
  if (inList && inList < asked.length) return null;
  return (inList > 0) !== sponsor ? "Yes" : "No";
}

/** FACT_FIELDS keys (src/lib/cv/facts.ts) and other spellings a fact may be stored under, per field. */
const FACT_NAMES: Partial<Record<FieldKey, string[]>> = {
  salary: ["salaryExpectation", "salary", "expectedSalary"],
  startDate: ["earliestStartDate", "startDate"],
  relocate: ["willingToRelocate", "relocate"],
  education: ["highestEducation", "education"],
  veteran: ["veteranStatus", "veteran"],
  disability: ["disabilityStatus", "disability"],
};

export interface FieldContext {
  /** The question as shown (countries in it decide work-authorization answers). */
  label?: string | null;
  /** The job's location, for questions that name no country. */
  jobLocation?: string | null;
}

/** Value for a field from profile → facts. Null = unknown (caller then tries answer bank / AI / the user). */
export function valueFor(key: FieldKey, b: Bundle, ctx: FieldContext = {}): string | null {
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
  const country = () => fact("country") ?? countriesIn(p.location)[0] ?? (p.location.includes(",") ? nonEmpty(p.location.split(",").pop()) : null);
  switch (key) {
    case "fullName": return nonEmpty(p.fullName);
    case "firstName": return nonEmpty(fact("firstName") ?? splitName(p.fullName).first);
    case "lastName": return nonEmpty(fact("lastName") ?? splitName(p.fullName).last);
    case "email": return nonEmpty(p.email);
    case "phone": return nonEmpty(p.phone);
    case "phoneCountry": return country() ?? (/^\+\d{1,3}(?=[\s-])/.exec(p.phone.trim())?.[0] ?? null);
    case "location": return nonEmpty(p.location);
    case "city": return fact("city") ?? nonEmpty(p.location.split(",")[0]);
    case "country": return country();
    case "linkedin": return link("linkedin");
    case "github": return link("github");
    case "portfolio": return link("portfolio", "website");
    case "website": return link("website", "portfolio", "github");
    case "twitter": return link("twitter", "x");
    case "resume": return null;
    // Never the raw fact text: a Yes/No that depends on the country asked about.
    case "workAuthorization": return authAnswer(f, false, ctx.label ?? "", ctx.jobLocation ?? "");
    case "needsSponsorship": {
      const v = authAnswer(f, true, ctx.label ?? "", ctx.jobLocation ?? "");
      if (v) return v;
      // A question naming a country the list can't answer stays with the user; one naming none uses the general fact.
      return countriesIn(ctx.label).length ? null : fact("needsSponsorship");
    }
    default: return fact(...(FACT_NAMES[key] ?? []), key);
  }
}

const YES = /^(yes|y|true|i am|i do|i will|i have|authori[sz]ed)\b/;
const NO = /^(no|n|false|i am not|i do not|i don't|i will not|not)\b(?!\/)/;
const NA = /^(n\/?a|not applicable|none)$/;
const DECLINE = /decline|prefer not|don'?t wish|do not wish|(do not|don'?t) want to (answer|say|disclose|self)|not to (say|answer|disclose)|rather not|choose not/;
const PLACEHOLDER = /^(select|choose|please select|--)/;

const aliasGroup = (s: string) => {
  const v = s.split(",").pop()!.trim();
  return Object.entries(COUNTRY_ALIASES).map(([n, a]) => [n, ...a]).find((g) => g.includes(v));
};

/** Years range an option covers ("3-5 years" → [3,5], "10+ years" → [10,∞], "less than 1 year" → [0,1)). */
function range(o: string): [number, number, boolean] | null {
  let m = /(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/.exec(o);
  if (m) return [Number(m[1]), Number(m[2]), true];
  m = /(\d+(?:\.\d+)?)\s*\+|(\d+(?:\.\d+)?)\s*(?:years?\s*)?(?:or more|and above|plus)|(?:more than|over|at least)\s*(\d+(?:\.\d+)?)/.exec(o);
  if (m) return [Number(m[1] ?? m[2] ?? m[3]), Infinity, true];
  m = /(?:less than|under|fewer than|<)\s*(\d+(?:\.\d+)?)/.exec(o);
  if (m) return [0, Number(m[1]), false];
  return null;
}
const NUMBER_VALUE = /^(\d+(?:\.\d+)?)\s*\+?\s*(years?|yrs?)?$/;

/** Options whose range holds n: lower-inclusive first ("5" → "5-10 years", not "3-5 years"). */
function pickRange(v: string, opts: { o: string; n: string }[]): string | null {
  const m = NUMBER_VALUE.exec(v);
  if (!m) return null;
  const n = Number(m[1]);
  const rs = opts.map((x) => ({ x, r: range(x.o.toLowerCase()) })).filter((y) => y.r);
  return (rs.find(({ r }) => n >= r![0] && n < r![1]) ?? rs.find(({ r }) => r![2] && n >= r![0] && n <= r![1]))?.x.o ?? null;
}

/** Words with spaces around, punctuation dropped: containment then means whole words ("male" is not in "female"). */
const words = (s: string) => ` ${s.replace(/[^a-z0-9+']+/g, " ").trim()} `;
const DEGREES: [RegExp, RegExp][] = [
  [/\b(ph ?d|doctor(ate)?|dphil)\b/, /ph ?d|doctor/],
  [/\b(master'?s?|msc|ms|ma|mba|meng|mtech|mphil|m\.s|m\.a)\b/, /master|mba/],
  [/\b(bachelor'?s?|bsc|bs|ba|be|beng|btech|bba|bcs|b\.s|b\.a)\b/, /bachelor/],
  [/\b(associate'?s?)\b/, /associate/],
  [/\b(high school|matric|intermediate|ssc|hssc|a levels?|o levels?|secondary)\b/, /high school|secondary/],
];

/**
 * Best option for a value (select / radio). Exact → n/a → yes/no/decline semantics → year ranges → whole-word
 * containment → country aliases → degree level → shared words (never for countries, cities or yes/no) → "Other" for countries.
 */
export function pickOption(value: string, options: string[], key?: FieldKey | null): string | null {
  const v = norm(value);
  if (!v || !options.length) return null;
  const opts = options.map((o) => ({ o, n: norm(o) })).filter((x) => x.n && !PLACEHOLDER.test(x.n));
  const exact = opts.find((x) => x.n === v);
  if (exact) return exact.o;
  if (NA.test(v)) return opts.find((x) => NA.test(x.n) || /not applicable/.test(x.n))?.o ?? null;
  for (const re of [DECLINE, NO, YES]) {
    if (re.test(v)) {
      const hit = opts.find((x) => re.test(x.n) && (re === DECLINE || !DECLINE.test(x.n)) && !NA.test(x.n));
      if (hit) return hit.o;
    }
  }
  const ranged = pickRange(v, opts);
  if (ranged) return ranged;
  const yesNo = YES.test(v) || NO.test(v) || opts.every((x) => YES.test(x.n) || NO.test(x.n) || DECLINE.test(x.n));
  const wv = words(v);
  const contains = opts.find((x) => words(x.n).includes(wv) || (x.n.length > 2 && wv.includes(words(x.n))));
  if (contains) return contains.o;
  const group = aliasGroup(v);
  const alias = group && opts.find((x) => group.includes(x.n));
  if (alias) return alias.o;
  const degree = DEGREES.find(([inValue]) => inValue.test(v));
  const level = degree && opts.find((x) => degree[1].test(x.n));
  if (level) return level.o;
  const place = key === "country" || key === "city" || key === "location" || key === "phoneCountry" || !!countriesIn(value).length;
  if (!place && !yesNo) {
    const ws = new Set(v.split(" ").filter((w) => w.length > 2));
    let best: { o: string; s: number } | null = null;
    for (const x of opts) {
      const s = x.n.split(" ").filter((w) => ws.has(w)).length;
      if (s && (!best || s > best.s)) best = { o: x.o, s };
    }
    if (best) return best.o;
  }
  // "Lahore, Pakistan" against a list of countries: the country it names.
  const country = place && countriesIn(value)[0];
  if (country && norm(country) !== v) return pickOption(country, options, key === "location" ? "country" : key);
  if (key === "country") return opts.find((x) => /^other\b/.test(x.n))?.o ?? null;
  return null;
}

/** Same thing, not just a shared word: containment either way, yes/no, a country alias, or a year range that holds it. */
export function strongMatch(value: string, option: string): boolean {
  const a = norm(value);
  const b = norm(option);
  if (!a || !b) return false;
  if (/^(yes|no)\b/.test(a) && /^(yes|no)\b/.test(b)) return a.slice(0, 2) === b.slice(0, 2);
  if (words(b).includes(words(a)) || words(a).includes(words(b))) return true;
  if (aliasGroup(a)?.includes(b)) return true;
  return pickRange(a, [{ o: option, n: b }]) === option;
}
