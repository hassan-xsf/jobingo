/**
 * Contract every job source implements. A source turns a query into RawJobs; src/lib/sources/store.ts
 * (owned by the discover pipeline) normalizes, dedupes and upserts them into `jobs`.
 */

export interface SourceQuery {
  keywords: string;
  location: string;
  remoteOnly: boolean;
  /** any | internship | fulltime | parttime | contract */
  jobType: string;
  maxAgeDays: number;
  /** Soft cap on results this source should return. */
  limit: number;
  /** For sources needing per-user keys (search providers). */
  userId: number;
  /** Epoch ms: multi-request sources stop starting new requests after this and return what they have. */
  deadline?: number;
}

export interface RawJob {
  source: string;
  externalId?: string | null;
  url: string;
  applyUrl?: string | null;
  title: string;
  company: string;
  companyDomain?: string | null;
  location?: string | null;
  remote?: boolean;
  /** internship | fulltime | parttime | contract | unknown */
  jobType?: string;
  /** Plain text (HTML stripped), may be empty if the source only lists cards. */
  description?: string;
  salary?: string | null;
  /** greenhouse | lever | ashby | workday | smartrecruiters | indeed | linkedin | other */
  ats?: string | null;
  postedAt?: Date | null;
}

/** Groups sources in the UI. Order here = display order. */
export const REGIONS = {
  pk: "Pakistan",
  "pk-govt": "Pakistan government & newspaper ads",
  gulf: "Gulf (UAE, Saudi, Qatar…)",
  global: "Global job boards",
  remote: "Remote-only boards",
  tech: "Startups & tech niches",
  ats: "Company career pages (ATS)",
} as const;
export type Region = keyof typeof REGIONS;

/** Government, testing-service and newspaper-ad boards: grouped apart and off by default (most searchers want private jobs). */
export const PK_GOVT = new Set(["jobsalert", "bpsc", "jobz", "njp", "punjabjobs", "iwork4sindh", "mansab", "ilmkidunya", "pakjobsbank", "jobscompk", "ots", "nts", "sts", "jobsbazaar", "sjp", "beoe"]);
/** The UI group of a source: its own region, except the PK government boards. */
export const regionOf = (s: { id: string; region: Region }): Region => (PK_GOVT.has(s.id) ? "pk-govt" : s.region);

export interface JobSource {
  id: string;
  name: string;
  /** Shown in the UI: "free, public API", "logged-out scrape", etc. */
  kind: string;
  region: Region;
  /** Only the user's browser (extension) can fetch it: the site blocks server fetches. The server skips it. */
  browserOnly?: boolean;
  /** Only the server can run it (needs its search engine + DB). Runs for extension users too, after their browser run. */
  serverOnly?: boolean;
  search(q: SourceQuery): Promise<RawJob[]>;
  /**
   * Newest jobs on the board, page n (1-based), no query: the crawler polls page 1 every few minutes and pages on
   * only while pages still bring new jobs. [] = past the last page.
   */
  latest?(page: number): Promise<RawJob[]>;
}
