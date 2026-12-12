import { webSearch } from "@/lib/search";
import { nextSlice } from "@/lib/sources/ats-common";
import { learnCompaniesFromUrls, SITES } from "@/lib/sources/ats-discovery";
import type { JobDef } from "./run-job";

/** Where Jobingo's users look: Pakistani cities, then remote. */
const PLACES = ["Pakistan", "Lahore", "Karachi", "Islamabad", "Rawalpindi", "Faisalabad", "Peshawar", "Multan", "remote", "remote worldwide"];

/** Every "site:<ats host> <place>" query, one per ATS and place. */
export const boardQueries = () => Object.values(SITES).flatMap((site) => PLACES.map((p) => `${site} ${p}`));

/** Queries per run: with the job every 3 hours, the whole list comes round about twice a day and DuckDuckGo stays un-throttled. */
const PER_RUN = 24;
const GAP_MS = 3000;

/**
 * Find company boards nobody searched for yet: web search for each ATS's job pages in Pakistani cities and remote,
 * and add every new board to `companies`, so the ATS sources and the crawler start polling it.
 */
export async function discoverBoards(): Promise<{ queries: number; links: number; added: number; errors: string[] }> {
  const queries = nextSlice("ats-discover", boardQueries(), PER_RUN);
  const urls: string[] = [];
  const errors: string[] = [];
  for (const [i, query] of queries.entries()) {
    if (i) await new Promise((ok) => setTimeout(ok, GAP_MS));
    for (const page of [0, 1]) {
      try {
        const results = await webSearch(query, { page });
        urls.push(...results.map((r) => r.url));
        if (results.length < 8) break;
      } catch (err) {
        errors.push(`${query}: ${err instanceof Error ? err.message : String(err)}`);
        break;
      }
    }
  }
  return { queries: queries.length, links: urls.length, added: await learnCompaniesFromUrls(urls), errors };
}

export const atsDiscoverJob: JobDef = {
  id: "ats-discover",
  title: "Find new company job boards (Greenhouse, Lever, Workday…) through web search",
  schedule: "20 */3 * * *",
  async run() {
    const r = await discoverBoards();
    return {
      processed: r.queries,
      succeeded: r.queries - r.errors.length,
      failed: r.errors.length,
      message: `${r.added} new company boards from ${r.links} links${r.errors.length ? `; failed ${r.errors.slice(0, 3).join("; ")}` : ""}`,
    };
  },
};
