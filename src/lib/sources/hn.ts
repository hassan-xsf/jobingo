import * as cheerio from "cheerio";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, domainOf, fetchJson, guessAts, matchesQuery, stripHtml } from "./util";

/**
 * Hacker News "Ask HN: Who is hiring?" (monthly). Top-level comments follow "Company | Role | Location | ..." by
 * convention; we parse that header line. Data via the free Algolia HN API.
 */

interface HnItem {
  id: number;
  title?: string | null;
  text?: string | null;
  created_at?: string;
  children?: HnItem[];
}

const ROLE = /\b(engineer|engineering|developer|dev|intern|internship|designer|manager|scientist|lead|analyst|architect|sre|devops|founding|head of|research|researcher|programmer|consultant|specialist|recruiter|marketing|sales|product|cto|data|ml|ai|frontend|backend|full[- ]?stack|ios|android|phd|postdoc|staff|principal|director)\b/i;
const PLACE = /\b(remote|onsite|on-site|in office|hybrid|worldwide|anywhere|usa?|uk|eu|europe|canada|germany|india|nyc|sf|bay area)\b|, ?[A-Z]{2}\b|[A-Z][a-z]+, [A-Z][a-z]+/;
const CLOSED = /no longer (taking|accepting|hiring)|position(s)? (has|have) been filled|\[closed\]|^\s*closed\b/i;

/** One RawJob per top-level comment whose first line looks like "Company | Role | Location". */
export function parseHnComments(items: HnItem[]): RawJob[] {
  const out: RawJob[] = [];
  for (const c of items) {
    if (!c.text) continue; // deleted / dead
    const text = stripHtml(c.text);
    if (CLOSED.test(text.slice(0, 300))) continue;
    // Header = first line that has pipes (a leading "UPDATE: ..." line is skipped).
    const header = text.split("\n").find((l) => l.split("|").length >= 3);
    if (!header) continue;
    const parts = header.split("|").map((p) => p.trim()).filter(Boolean);
    const company = parts[0].replace(/\s*\((?:yc|series|seed)[^)]*\)\s*/gi, " ").trim();
    const role = parts.slice(1).find((p) => ROLE.test(p) && !/^https?:/i.test(p));
    if (!company || !role || company.length > 80) continue;
    const location = parts.slice(1).filter((p) => p !== role && PLACE.test(p) && !/^https?:/i.test(p) && p.length < 80).join(" | ");
    const $ = cheerio.load(c.text);
    const applyUrl =
      $("a")
        .map((_, a) => $(a).attr("href") ?? "")
        .get()
        .find((h) => /^https?:/i.test(h) && !/ycombinator\.com$/.test(domainOf(h) ?? "")) ?? null;
    out.push({
      source: "hn",
      externalId: String(c.id),
      url: `https://news.ycombinator.com/item?id=${c.id}`,
      applyUrl,
      title: role.slice(0, 200),
      company,
      companyDomain: applyUrl && !guessAts(applyUrl) ? domainOf(applyUrl) : null,
      location,
      remote: detectRemote(location, header),
      jobType: detectJobType(role, header),
      description: text,
      ats: applyUrl ? (guessAts(applyUrl) ?? "other") : "other",
      postedAt: c.created_at ? new Date(c.created_at) : null,
    });
  }
  return out;
}

async function latestThread(): Promise<HnItem> {
  const stories = await fetchJson<{ hits: { objectID: string; title: string }[] }>(
    "https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=10",
  );
  const hit = stories.hits.find((h) => /^ask hn: who is hiring/i.test(h.title));
  if (!hit) throw new Error("No 'Who is hiring?' thread found");
  return fetchJson<HnItem>(`https://hn.algolia.com/api/v1/items/${hit.objectID}`, { signal: AbortSignal.timeout(60_000) });
}

export const hnSource: JobSource = {
  id: "hn",
  region: "tech",
  name: "Hacker News: Who is hiring?",
  kind: "free public API (monthly thread)",
  async search(q) {
    const jobs = await cached("hn:jobs", async () => parseHnComments((await latestThread()).children ?? []), 6 * 3_600_000);
    // The thread is up to a month old; the post date of the comment is what matters, not the source's age window.
    return jobs.filter((j) => matchesQuery(j, { ...q, maxAgeDays: Math.max(q.maxAgeDays, 31) })).slice(0, q.limit);
  },
};
