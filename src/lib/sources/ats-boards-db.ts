import { and, eq, isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { seedBoards, setBoardProvider, type Board } from "./ats-common";

/** Seed list + every company learned for this ATS (ats-discovery adds rows as it finds boards). */
export async function dbBoards(ats: string): Promise<Board[]> {
  const rows = await db
    .select({ slug: schema.companies.atsSlug, name: schema.companies.name, domain: schema.companies.domain })
    .from(schema.companies)
    .where(and(eq(schema.companies.ats, ats), isNotNull(schema.companies.atsSlug)))
    .catch(() => []);
  const out = new Map<string, Board>();
  for (const s of seedBoards(ats)) out.set(s.slug.toLowerCase(), s);
  for (const r of rows) {
    const key = r.slug!.toLowerCase();
    out.set(key, { slug: r.slug!, name: r.name || out.get(key)?.name || r.slug!, domain: r.domain ?? out.get(key)?.domain ?? null });
  }
  return [...out.values()];
}

setBoardProvider(dbBoards);
