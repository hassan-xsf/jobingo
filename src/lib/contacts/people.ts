import { webSearch, type SearchResult } from "@/lib/search";
import { nameTokens } from "./domain";
import { splitName } from "./patterns";

export interface Person {
  name: string;
  title: string;
  linkedinUrl: string;
}

const MAX_PEOPLE = 8;
const ROLE_WORDS = /recruit|talent|sourc|engineer|developer|manager|head|director|lead|founder|cto|ceo|coo|vp|chief|people|hr\b|designer|product|partner|coordinator|scientist|analyst|architect/i;

/** Who to look for, given the job title. Recruiters always; plus the likely hiring manager. */
export function roleQuery(jobTitle = ""): string {
  const t = jobTitle.toLowerCase();
  if (/intern|graduate|new grad|campus|co-?op|apprentice/.test(t)) return `("university recruiter" OR "campus recruiter" OR "early careers")`;
  if (/engineer|developer|software|sre|devops|data|machine learning|\bml\b|\bai\b|backend|frontend|full.?stack|mobile|ios|android|qa/.test(t))
    return `("engineering manager" OR "head of engineering" OR "vp engineering" OR cto)`;
  if (/design|ux|ui\b/.test(t)) return `("design manager" OR "head of design")`;
  if (/product manager|\bpm\b|product owner/.test(t)) return `("head of product" OR "director of product")`;
  if (/market|growth|seo|content/.test(t)) return `("head of marketing" OR "marketing director")`;
  if (/sales|account exec|business development|bdr|sdr/.test(t)) return `("head of sales" OR "sales director")`;
  return `("hiring manager" OR "head of")`;
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Does this text mention the company (all significant tokens, or the joined name)? */
export function mentionsCompany(text: string, company: string): boolean {
  const t = norm(text);
  const tokens = nameTokens(company);
  if (!tokens.length) return false;
  return tokens.every((tok) => new RegExp(`\\b${tok}\\b`).test(t)) || t.replace(/[^a-z0-9]/g, "").includes(tokens.join(""));
}

/**
 * One LinkedIn search result -> person. Titles look like
 *   "Jane Doe - Technical Recruiter - Stripe | LinkedIn"
 *   "Jane Doe – Stripe | LinkedIn"            (no title: take it from the snippet if it says "Recruiter at Stripe")
 */
export function parseLinkedInResult(r: SearchResult, company: string): Person | null {
  const m = r.url.match(/^https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([^/?#]+)/i);
  if (!m) return null;
  const head = r.title.replace(/\s*[|·]\s*LinkedIn.*$/i, "").trim();
  const parts = head.split(/\s+[-–—|]\s+/).map((p) => p.trim()).filter(Boolean);
  const name = (parts[0] ?? "").replace(/,.*$/, "").replace(/\s+/g, " ").trim();
  if (!name || name.split(" ").length > 5 || /[0-9@]/.test(name) || !splitName(name)) return null;
  if (!mentionsCompany(`${r.title} ${r.snippet}`, company)) return null;
  let title = parts.length >= 3 ? parts[1] : parts[1] && !mentionsCompany(parts[1], company) ? parts[1] : "";
  if (!title) {
    // Snippets are prose; only trust a short "Role at Company" lead-in that names a real job.
    const lead = r.snippet.match(/^([A-Z][^.·|«»"“”]{2,60}?)\s+(?:at|@)\s+/)?.[1]?.trim() ?? "";
    title = ROLE_WORDS.test(lead) && lead.split(/\s+/).length <= 6 ? lead : "";
  }
  title = title.replace(/\s+(?:at|@)\s+.*$/i, "").trim();
  return { name, title: title.slice(0, 120), linkedinUrl: `https://www.linkedin.com/in/${m[1]}` };
}

/** Recruiters and likely hiring managers at `company` from public LinkedIn search results. */
export async function findPeople(company: string, jobTitle = "", userId?: number): Promise<Person[]> {
  const queries = [
    `site:linkedin.com/in "${company}" (recruiter OR "talent acquisition" OR "technical recruiter" OR "talent partner")`,
    `site:linkedin.com/in "${company}" ${roleQuery(jobTitle)}`,
  ];
  const byUrl = new Map<string, Person>();
  for (const q of queries) {
    const results = await webSearch(q, { userId }).catch(() => [] as SearchResult[]);
    for (const r of results) {
      const p = parseLinkedInResult(r, company);
      if (p && !byUrl.has(p.linkedinUrl) && ![...byUrl.values()].some((x) => x.name.toLowerCase() === p.name.toLowerCase())) {
        byUrl.set(p.linkedinUrl, p);
      }
    }
    if (byUrl.size >= MAX_PEOPLE) break;
  }
  return [...byUrl.values()].slice(0, MAX_PEOPLE);
}
