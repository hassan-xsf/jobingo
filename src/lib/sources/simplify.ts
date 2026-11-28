import type { JobSource, RawJob } from "./types";
import { cached, detectRemote, fetchJson, guessAts, matchesQuery } from "./util";

/**
 * SimplifyJobs' community-curated GitHub lists (internships + new grad). Each listings.json is ~13MB, so it is
 * fetched at most every 6h per process. Summer2027-Internships currently serves the same file as Summer2026
 * (renamed repo); listings are deduped by id so both URLs are safe to keep.
 */

const LISTS: { url: string; jobType: string }[] = [
  { url: "https://raw.githubusercontent.com/SimplifyJobs/Summer2026-Internships/dev/.github/scripts/listings.json", jobType: "internship" },
  { url: "https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json", jobType: "internship" },
  { url: "https://raw.githubusercontent.com/SimplifyJobs/New-Grad-Positions/dev/.github/scripts/listings.json", jobType: "fulltime" },
];

interface Listing {
  id: string;
  company_name: string;
  title: string;
  url: string;
  active: boolean;
  is_visible: boolean;
  locations?: string[];
  terms?: string[];
  sponsorship?: string;
  degrees?: string[];
  category?: string;
  date_posted?: number;
}

export function mapSimplify(listings: Listing[], jobType: string): RawJob[] {
  return listings
    .filter((l) => l.active && l.is_visible && l.url && l.title && l.company_name)
    .map((l) => {
      const location = (l.locations ?? []).join("; ");
      const facts = [
        l.category && `Category: ${l.category}`,
        l.terms?.length && !l.terms.includes("N/A") && `Terms: ${l.terms.join(", ")}`,
        l.sponsorship && `Sponsorship: ${l.sponsorship}`,
        l.degrees?.length && `Degrees: ${l.degrees.join(", ")}`,
      ].filter(Boolean);
      return {
        source: "simplify",
        externalId: l.id,
        url: l.url,
        applyUrl: l.url,
        title: l.title,
        company: l.company_name,
        location,
        remote: detectRemote(location),
        jobType,
        description: facts.join("\n"),
        ats: guessAts(l.url) ?? "other",
        postedAt: l.date_posted ? new Date(l.date_posted * 1000) : null,
      };
    });
}

async function allListings(): Promise<RawJob[]> {
  const seen = new Set<string>();
  const out: RawJob[] = [];
  for (const list of LISTS) {
    const listings = await cached(`simplify:${list.url}`, () => fetchJson<Listing[]>(list.url, { signal: AbortSignal.timeout(90_000) }), 6 * 3_600_000).catch((err) => {
      console.warn(`[simplify] ${list.url}: ${err instanceof Error ? err.message : String(err)}`);
      return [] as Listing[];
    });
    for (const job of mapSimplify(listings, list.jobType)) {
      if (seen.has(job.externalId!)) continue;
      seen.add(job.externalId!);
      out.push(job);
    }
  }
  return out;
}

export const simplifySource: JobSource = {
  id: "simplify",
  region: "tech",
  name: "SimplifyJobs lists (internships, new grad)",
  kind: "free curated GitHub lists",
  async search(q) {
    const jobs = await allListings();
    return jobs
      .filter((j) => matchesQuery(j, q))
      .sort((a, b) => (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0))
      .slice(0, q.limit);
  },
};
