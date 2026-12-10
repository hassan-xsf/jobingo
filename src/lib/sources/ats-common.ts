import { SEED_COMPANIES } from "./seed-companies";
import type { RawJob, SourceQuery } from "./types";
import { HttpError, deadBoards, matchesQuery, pLimit } from "./util";

// Browser-safe (bundled into the extension). The server plugs in DB boards via ats-boards-db.ts.

export interface Board {
  slug: string;
  name: string;
  domain: string | null;
}

export const seedBoards = (ats: string): Board[] => SEED_COMPANIES.filter((s) => s.ats === ats).map((s) => ({ slug: s.slug, name: s.name, domain: s.domain ?? null }));

let provider: (ats: string) => Promise<Board[]> = async (ats) => seedBoards(ats);
/** Server: seed + learned companies from the DB. Extension: the list the server sent. */
export function setBoardProvider(p: (ats: string) => Promise<Board[]>) {
  provider = p;
}

export async function boardsFor(ats: string): Promise<Board[]> {
  return (await provider(ats)).filter((b) => !deadBoards.has(`${ats}:${b.slug.toLowerCase()}`));
}

/** Fetch boards 4 at a time. A 404 board is marked dead; other board errors are skipped so one bad board never fails the source. */
async function fetchBoards(ats: string, boards: Board[], fetchBoard: (b: Board) => Promise<RawJob[]>, deadline?: number): Promise<RawJob[]> {
  const limit = pLimit(4);
  const lists = await Promise.all(
    boards.map((b) =>
      limit(async () => {
        if (deadline && Date.now() > deadline) return [];
        try {
          return await fetchBoard(b);
        } catch (err) {
          if (err instanceof HttpError && err.status === 404) deadBoards.add(`${ats}:${b.slug.toLowerCase()}`);
          else console.warn(`[${ats}] ${b.slug}: ${err instanceof Error ? err.message : String(err)}`);
          return [];
        }
      }),
    ),
  );
  return lists.flat();
}

/** Fetch every board, keep jobs matching the query, newest first, up to q.limit. */
export async function searchBoards(
  ats: string,
  q: SourceQuery,
  fetchBoard: (b: Board) => Promise<RawJob[]>,
  /** Optional: fill in descriptions for the matched jobs only (cheap list endpoint + detail calls). */
  enrich?: (jobs: RawJob[]) => Promise<RawJob[]>,
): Promise<RawJob[]> {
  const matched = (await fetchBoards(ats, await boardsFor(ats), fetchBoard, q.deadline))
    .filter((j) => matchesQuery({ title: j.title, description: j.description, location: j.location, remote: j.remote, jobType: j.jobType, postedAt: j.postedAt }, q))
    .sort((a, b) => (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0))
    .slice(0, q.limit);
  return enrich ? enrich(matched) : matched;
}

const cursors = new Map<string, number>();
/** The next `size` items for `key`, wrapping around: each call moves on, so repeated calls cycle through every item. */
export function nextSlice<T>(key: string, items: T[], size: number): T[] {
  if (items.length <= size) return items;
  const start = (cursors.get(key) ?? 0) % items.length;
  cursors.set(key, start + size);
  return [...items, ...items].slice(start, start + size);
}

const PK_PLACE = /\b(pakistan|lahore|karachi|islamabad|rawalpindi|faisalabad|peshawar|multan|quetta|sialkot|gujranwala)\b/i;
const ANYWHERE = /\b(remote|anywhere|worldwide|global(ly)?|work from home|wfh|distributed|fully|first|job|or|in|the|world|emea|apac|asia|mena|middle east)\b|[-–()/,|;:•·]/gi;

/**
 * Jobs a Pakistan-based user can take: located in Pakistan, or remote with no other country/city named
 * ("Remote", "Remote - Worldwide", "Remote, EMEA" pass; "Remote - US", "New York or Remote" don't).
 * shortcut: region names are a fixed list, extend ANYWHERE if good remote jobs get dropped.
 */
export function pkOrRemote(j: Pick<RawJob, "location" | "remote">): boolean {
  const loc = j.location ?? "";
  if (PK_PLACE.test(loc)) return true;
  return !!j.remote && !loc.replace(ANYWHERE, "").trim();
}

/** Boards polled per crawler call: with the crawl every 5 min, 20 boards per call stays polite on each ATS. */
const SLICE = 20;

/**
 * Crawler entry for an ATS source: page 1 = the next slice of boards (rotating, so successive crawls cover them all),
 * keeping only Pakistan / remote jobs. Later pages are [] so the crawler never pages through boards.
 */
export async function latestBoards(
  ats: string,
  page: number,
  fetchBoard: (b: Board) => Promise<RawJob[]>,
  enrich?: (jobs: RawJob[]) => Promise<RawJob[]>,
): Promise<RawJob[]> {
  if (page > 1) return [];
  const jobs = (await fetchBoards(ats, nextSlice(ats, await boardsFor(ats), SLICE), fetchBoard)).filter(pkOrRemote);
  return enrich ? enrich(jobs) : jobs;
}

export const toDate = (v: string | number | null | undefined): Date | null => {
  if (v === null || v === undefined || v === "") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
