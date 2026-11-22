/**
 * Email address patterns. Pure (no I/O). A pattern is a template such as "{first}.{last}" where
 * {first} {last} are full name parts and {f} {l} their initials.
 */

export const PATTERNS = [
  "{first}.{last}",
  "{first}",
  "{first}{last}",
  "{f}{last}",
  "{f}.{last}",
  "{first}_{last}",
  "{first}-{last}",
  "{first}{l}",
  "{last}",
  "{last}.{first}",
  "{last}{f}",
  "{first}.{l}",
] as const;

/** Most common in the wild; used when nothing better is known. */
export const DEFAULT_PATTERN = "{first}.{last}";

/** "José-María" -> "josemaria"; drops anything not a-z. */
export function normalizeNamePart(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

/** "Dr. Jane van der Berg, MBA" -> { first: "jane", last: "vanderberg" }. Null if no usable first+last. */
export function splitName(full: string): { first: string; last: string } | null {
  const cleaned = full
    .replace(/\(.*?\)|".*?"/g, " ")
    .split(",")[0]
    .replace(/\b(dr|mr|mrs|ms|miss|prof|sir)\.?\s+/gi, " ")
    .trim();
  const words = cleaned.split(/\s+/).filter((w) => /\p{L}/u.test(w) && !/^\p{L}\.?$/u.test(w));
  if (words.length < 2) return null;
  const first = normalizeNamePart(words[0]);
  const lastWords = words.slice(1);
  // Keep particles with the surname ("van der Berg"), otherwise the final word.
  const particle = lastWords.findIndex((w) => /^(van|von|de|der|den|da|di|del|la|le|du|bin|al)$/i.test(w));
  const last = normalizeNamePart(particle >= 0 ? lastWords.slice(particle).join("") : lastWords[lastWords.length - 1]);
  return first && last ? { first, last } : null;
}

export function applyPattern(pattern: string, first: string, last: string, domain: string): string | null {
  const f = normalizeNamePart(first);
  const l = normalizeNamePart(last);
  if (!f || (!l && /\{l(ast)?\}/.test(pattern))) return null;
  const local = pattern.replace("{first}", f).replace("{last}", l).replace("{f}", f[0]).replace("{l}", l[0] ?? "");
  return `${local}@${domain.toLowerCase()}`;
}

export function candidateEmails(first: string, last: string, domain: string): string[] {
  return [...new Set(PATTERNS.map((p) => applyPattern(p, first, last, domain)).filter((e): e is string => !!e))];
}

/**
 * Best pattern from known addresses at `domain`. Names known: exact match against every pattern.
 * Names unknown: shape only ("a.b" → {first}.{last}, "ab_cd" → {first}_{last}); single words are too ambiguous.
 * Returns null when nothing points anywhere.
 */
export function inferPattern(known: { email: string; first?: string; last?: string }[], domain: string): string | null {
  const votes = new Map<string, number>();
  const vote = (p: string, w: number) => votes.set(p, (votes.get(p) ?? 0) + w);
  const d = domain.toLowerCase();
  for (const k of known) {
    const email = k.email.toLowerCase();
    if (!email.endsWith(`@${d}`)) continue;
    const local = email.split("@")[0];
    if (k.first && k.last) {
      for (const p of PATTERNS) if (applyPattern(p, k.first, k.last, d) === email) vote(p, 3);
      continue;
    }
    if (/^[a-z]{2,}\.[a-z]{2,}$/.test(local)) vote("{first}.{last}", 1);
    else if (/^[a-z]{2,}_[a-z]{2,}$/.test(local)) vote("{first}_{last}", 1);
    else if (/^[a-z]{2,}-[a-z]{2,}$/.test(local)) vote("{first}-{last}", 1);
    else if (/^[a-z]\.[a-z]{2,}$/.test(local)) vote("{f}.{last}", 1);
  }
  let best: string | null = null;
  let bestVotes = 0;
  for (const [p, n] of votes) if (n > bestVotes) [best, bestVotes] = [p, n];
  return best;
}
