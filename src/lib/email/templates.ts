/** Pure helpers for cold email copy: no DB, no network. */

export interface EmailVars {
  firstName: string;
  fullName: string;
  role: string;
  company: string;
  pitch: string;
  links: string;
  [k: string]: string;
}

/** {{var}} → value. Unknown vars stay as-is so validateDraft catches them. */
export function renderTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => (k in vars ? vars[k] : m)).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function buildVars(input: {
  contactName?: string | null;
  fullName: string;
  role?: string | null;
  company?: string | null;
  headline?: string | null;
  summary?: string | null;
  links?: Record<string, string>;
}): EmailVars {
  const first = (input.contactName ?? "").trim().split(/\s+/)[0] ?? "";
  const pitch = input.headline?.trim()
    ? `I'm ${/^(a|an|the)\s/i.test(input.headline.trim()) ? "" : "a "}${input.headline.trim().replace(/\.$/, "")}.`
    : (input.summary ?? "").split(/(?<=\.)\s/)[0]?.trim() ?? "";
  return {
    firstName: first || "there",
    fullName: input.fullName.trim(),
    role: input.role?.trim() || "open roles",
    company: input.company?.trim() || "your team",
    pitch,
    links: Object.values(input.links ?? {}).filter(Boolean).join(" · "),
  };
}

export const MAX_BODY_WORDS = 160;
export const MAX_SUBJECT_CHARS = 120;

/** Null when OK, else why the draft can't be sent as-is. */
export function validateDraft(d: { subject: string; body: string }, opts: { mustInclude?: string[] } = {}): string | null {
  const all = `${d.subject}\n${d.body}`;
  if (!d.subject.trim()) return "empty subject";
  if (d.subject.length > MAX_SUBJECT_CHARS) return `subject over ${MAX_SUBJECT_CHARS} chars`;
  if (/\n/.test(d.subject.trim())) return "subject has a line break";
  if (!d.body.trim()) return "empty body";
  if (/\{\{[^}]*\}\}/.test(all)) return "unfilled {{variable}}";
  if (/\[[^\]\n]{2,40}\]/.test(all)) return "leftover [placeholder]";
  const words = d.body.trim().split(/\s+/).length;
  if (words > MAX_BODY_WORDS) return `body is ${words} words (max ${MAX_BODY_WORDS})`;
  for (const m of opts.mustInclude ?? []) if (m && !all.includes(m)) return `missing "${m}"`;
  return null;
}

export const FOOTER = "If you're not the right person, just reply and I won't follow up.";

/** Plain text → minimal HTML (escaped, paragraphs, links). */
export function textToHtml(text: string): string {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const linked = esc.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
  return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${linked
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`)
    .join("")}</div>`;
}
