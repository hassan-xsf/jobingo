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

export interface JobSource {
  id: string;
  name: string;
  /** Shown in the UI: "free, public API", "logged-out scrape", etc. */
  kind: string;
  search(q: SourceQuery): Promise<RawJob[]>;
}
