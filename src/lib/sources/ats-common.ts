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

/**
 * Fetch every board (4 at a time), keep jobs matching the query, newest first, up to q.limit.
 * A 404 board is marked dead; other board errors are skipped so one bad board never fails the source.
 */
export async function searchBoards(
  ats: string,
  q: SourceQuery,
  fetchBoard: (b: Board) => Promise<RawJob[]>,
  /** Optional: fill in descriptions for the matched jobs only (cheap list endpoint + detail calls). */
  enrich?: (jobs: RawJob[]) => Promise<RawJob[]>,
): Promise<RawJob[]> {
  const limit = pLimit(4);
  const boards = await boardsFor(ats);
  const lists = await Promise.all(
    boards.map((b) =>
      limit(async () => {
        if (q.deadline && Date.now() > q.deadline) return [];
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
  const matched = lists
    .flat()
    .filter((j) => matchesQuery({ title: j.title, description: j.description, location: j.location, remote: j.remote, jobType: j.jobType, postedAt: j.postedAt }, q))
    .sort((a, b) => (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0))
    .slice(0, q.limit);
  return enrich ? enrich(matched) : matched;
}

export const toDate = (v: string | number | null | undefined): Date | null => {
  if (v === null || v === undefined || v === "") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
