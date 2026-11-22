import type { CheerioAPI } from "cheerio";
import type { AnyNode, Element } from "domhandler";

// Ported from LEDO src/lib/scraper/html.ts (only what contacts needs).

const NON_TEXT_TAGS = new Set(["script", "style", "noscript", "template", "svg", "iframe", "head", "object"]);

export function absoluteUrl(href: string | undefined | null, base: string): string | null {
  const raw = href?.trim();
  if (!raw || /^(javascript|data|about|blob|mailto|tel):/i.test(raw)) return null;
  try {
    const u = new URL(raw, base);
    return /^https?:$/.test(u.protocol) ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Hostname without "www.", lowercased. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function visibleText($: CheerioAPI, root: AnyNode | AnyNode[], skip: (el: Element) => boolean = () => false): string {
  const parts: string[] = [];
  const walk = (node: AnyNode) => {
    if (node.type === "text") {
      parts.push(node.data);
      return;
    }
    if (node.type !== "tag" && node.type !== "root") return;
    if (node.type === "tag" && (NON_TEXT_TAGS.has(node.name) || skip(node))) return;
    for (const child of node.children) walk(child);
  };
  for (const node of Array.isArray(root) ? root : [root]) walk(node);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export function jsonLdObjects($: CheerioAPI): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const add = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(add);
    else if (value && typeof value === "object") {
      const obj = value as Record<string, unknown>;
      out.push(obj);
      if (obj["@graph"]) add(obj["@graph"]);
    }
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      add(JSON.parse($(el).text()));
    } catch {
      // Malformed JSON-LD is common; ignore it.
    }
  });
  return out;
}

export function findJsonLdValues(value: unknown, key: string, out: string[] = [], depth = 0): string[] {
  if (depth > 8 || !value || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    for (const v of value) findJsonLdValues(v, key, out, depth + 1);
    return out;
  }
  for (const [k, v] of Object.entries(value)) {
    if (k === key && typeof v === "string") out.push(v);
    if (v && typeof v === "object") findJsonLdValues(v, key, out, depth + 1);
  }
  return out;
}

/** Minimal robots.txt parser (LEDO robots.ts): our UA group or "*", longest match wins, Allow wins ties. */
export function parseRobots(txt: string, userAgent: string): (url: string) => boolean {
  const ua = userAgent.toLowerCase();
  const groups: { agents: string[]; rules: { allow: boolean; pattern: RegExp; length: number }[] }[] = [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const rawLine of txt.split(/\r?\n/)) {
    const m = rawLine.replace(/#.*/, "").trim().match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current || (key !== "allow" && key !== "disallow") || (key === "disallow" && value === "")) continue;
    const anchored = value.endsWith("$");
    const body = (anchored ? value.slice(0, -1) : value)
      .split("*")
      .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");
    current.rules.push({ allow: key === "allow", pattern: new RegExp(`^${body}${anchored ? "$" : ""}`), length: value.length });
  }
  const specific = groups.filter((g) => g.agents.some((a) => a !== "*" && a !== "" && ua.includes(a)));
  const rules = (specific.length ? specific : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  return (url: string) => {
    let path: string;
    try {
      const u = new URL(url);
      path = u.pathname + u.search;
    } catch {
      return true;
    }
    let best: (typeof rules)[number] | null = null;
    for (const r of rules) {
      if (r.pattern.test(path) && (!best || r.length > best.length || (r.length === best.length && r.allow))) best = r;
    }
    return best ? best.allow : true;
  };
}
