import type { CheerioAPI } from "cheerio";
import { findJsonLdValues, jsonLdObjects, visibleText } from "./html";

// Ported from LEDO src/lib/scraper/emails.ts; role inboxes re-ranked for hiring (careers@ before info@).

const EMAIL_RE = /[a-z0-9][a-z0-9._+-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}/gi;
const EMAIL_EXACT = /^[a-z0-9][a-z0-9._+-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const OBFUSCATED_RE =
  /([a-z0-9][a-z0-9._+-]{0,63})\s*(\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\}|\s+at\s+)\s*([a-z0-9-]+(?:(?:\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\})\s*|\s+dot\s+|\.)[a-z0-9-]+)+)/gi;
const FILE_SUFFIX = /\.(png|jpe?g|gif|svg|webp|avif|ico|bmp|tiff?|css|js|json|mp4|webm|woff2?|ttf|eot|pdf)$/;

const JUNK_DOMAINS = new Set([
  "example.com", "example.org", "example.net", "domain.com", "email.com", "yourdomain.com", "yoursite.com",
  "yourcompany.com", "company.com", "website.com", "mysite.com", "mydomain.com", "site.com", "test.com",
  "address.com", "placeholder.com", "sentry.io", "wixpress.com", "schema.org", "w3.org", "wordpress.org",
  "wordpress.com", "gravatar.com", "jquery.com", "godaddy.com", "squarespace.com", "wix.com", "weebly.com",
]);
const JUNK_LOCALS = new Set([
  "your", "you", "youremail", "your.email", "your-email", "yourname", "your.name", "name", "email", "user",
  "username", "someone", "somebody", "john", "johndoe", "john.doe", "jane", "janedoe", "jane.doe", "test",
  "example", "sample", "firstname", "lastname", "firstname.lastname", "first.last", "abc", "xyz", "noreply",
  "no-reply", "no_reply", "donotreply", "do-not-reply", "mailer-daemon", "wordpress",
]);

/** Inboxes a job seeker should write to, best first. */
export const HIRING_LOCALS = ["careers", "career", "jobs", "job", "recruiting", "recruitment", "recruiter", "talent", "hiring", "hr", "people", "join", "work", "internships", "intern"];
/** Generic inboxes: usable when there is no hiring inbox. */
export const GENERAL_LOCALS = ["hello", "hi", "contact", "info", "team", "office", "founders", "admin", "inquiries", "enquiries"];
/** Never write to these about a job. */
const SKIP_LOCALS = /^(support|help|billing|sales|press|media|security|privacy|legal|abuse|dpo|gdpr|accounts?|invoices?|partners?|marketing|feedback|bugs?|status|api|dev|webmaster|postmaster)$/;

const FREE_PROVIDERS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com",
  "icloud.com", "me.com", "mac.com", "aol.com", "protonmail.com", "proton.me",
]);

export function cleanEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase().replace(/^mailto:/, "").replace(/[.,;:]+$/, "");
  if (email.length > 80 || !EMAIL_EXACT.test(email)) return null;
  const [local, domain] = email.split("@");
  if (FILE_SUFFIX.test(email) || /@\d+x\./.test(email)) return null;
  if (local.includes("..") || local.endsWith(".")) return null;
  if (JUNK_LOCALS.has(local) || /^[a-f0-9]{16,}$/.test(local)) return null;
  if (JUNK_DOMAINS.has(domain) || [...JUNK_DOMAINS].some((d) => domain.endsWith(`.${d}`))) return null;
  if (/sentry|wixpress|cloudflare/.test(domain)) return null;
  return email;
}

export function decodeCfEmail(hex: string): string | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length < 4 || hex.length % 2) return null;
  const key = parseInt(hex.slice(0, 2), 16);
  let out = "";
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return out;
}

function fromMailto(href: string): string[] {
  let value = href.replace(/^mailto:/i, "").split("?")[0];
  try {
    value = decodeURIComponent(value);
  } catch {
    // keep raw value
  }
  return value.split(/[,;]/);
}

function fromObfuscatedText(text: string): string[] {
  const out: string[] = [];
  for (const [, local, at, domainPart] of text.matchAll(OBFUSCATED_RE)) {
    // " at " alone is too common in prose; require a spelled-out "dot" too.
    if (!/[[({]/.test(at) && !/\bdot\b/i.test(domainPart)) continue;
    const domain = domainPart.replace(/\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\}|\s+dot\s+)\s*/gi, ".");
    out.push(`${local}@${domain.replace(/\s+/g, "")}`);
  }
  return out;
}

export const onSite = (domain: string, siteDomain: string) =>
  domain === siteDomain || domain.endsWith(`.${siteDomain}`) || siteDomain.endsWith(`.${domain}`);

/** Plausible addresses on a page, deduped, lowercased. Source-only (JS/CSS) hits are kept only if on-site. */
export function extractEmails($: CheerioAPI, html: string, siteDomain?: string): string[] {
  const raw: string[] = [];
  $('a[href^="mailto:" i]').each((_, el) => {
    raw.push(...fromMailto($(el).attr("href") ?? ""));
  });
  $("[data-cfemail]").each((_, el) => {
    const d = decodeCfEmail($(el).attr("data-cfemail") ?? "");
    if (d) raw.push(d);
  });
  $('a[href*="/cdn-cgi/l/email-protection#"]').each((_, el) => {
    const d = decodeCfEmail(($(el).attr("href") ?? "").split("#")[1] ?? "");
    if (d) raw.push(d);
  });
  for (const obj of jsonLdObjects($)) raw.push(...findJsonLdValues(obj, "email"));
  const text = visibleText($, $.root().get(0)!);
  raw.push(...fromObfuscatedText(text), ...(text.match(EMAIL_RE) ?? []));
  const source = html.replace(/&#0*64;|&#x0*40;|&commat;/gi, "@").replace(/%40/g, "@").replace(/\\u00[0-9a-f]{2}|\\[nrt]|%[0-9a-f]{2}/gi, " ");
  for (const e of source.match(EMAIL_RE) ?? []) {
    const domain = e.toLowerCase().split("@")[1] ?? "";
    if (!siteDomain || onSite(domain, siteDomain)) raw.push(e);
  }
  const seen = new Set<string>();
  for (const c of raw) {
    const e = cleanEmail(c);
    if (e) seen.add(e);
  }
  return [...seen];
}

export type EmailKind = "hiring" | "general" | "personal" | "skip";

export function emailKind(email: string): EmailKind {
  const local = email.split("@")[0];
  if (HIRING_LOCALS.includes(local)) return "hiring";
  if (GENERAL_LOCALS.includes(local)) return "general";
  if (SKIP_LOCALS.test(local)) return "skip";
  return "personal";
}

/** Best first: on-site, then hiring inboxes, then personal, then general; off-site webmail last. */
export function rankEmails(emails: string[], siteDomain: string): string[] {
  const score = (e: string) => {
    const [local, domain] = e.split("@");
    const kind = emailKind(e);
    let s = onSite(domain, siteDomain) ? 100 : FREE_PROVIDERS.has(domain) ? 10 : 0;
    if (kind === "hiring") s += 60 - HIRING_LOCALS.indexOf(local);
    else if (kind === "personal") s += 30;
    else if (kind === "general") s += 20 - GENERAL_LOCALS.indexOf(local);
    else s -= 50;
    return s;
  };
  return emails
    .map((email, i) => ({ email, i, s: score(email) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.email);
}
