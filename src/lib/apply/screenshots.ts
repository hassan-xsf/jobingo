import { readdir, rm, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";

/** Auto-apply screenshots live in ./screenshots; only .png files inside it are ever deleted. */
const dir = () => resolve(process.cwd(), "screenshots");
const inside = (file: string) => file.startsWith(dir() + sep) && file.endsWith(".png");

/** Delete the screenshot files of applications that are being deleted. */
export async function removeScreenshots(paths: (string | null)[]) {
  for (const p of paths) {
    const file = p ? resolve(process.cwd(), p) : "";
    if (file && inside(file)) await rm(file, { force: true }).catch(() => {});
  }
}

/**
 * Screenshot files no application points at any more (a deleted user's applications cascade away in the DB).
 * Only files older than an hour: auto-apply writes the file just before it inserts the row.
 */
export async function pruneScreenshots(): Promise<number> {
  const names = await readdir(dir()).catch(() => [] as string[]);
  if (!names.length) return 0;
  const rows = await db.select({ s: schema.applications.screenshot }).from(schema.applications).where(isNotNull(schema.applications.screenshot));
  const used = new Set(rows.map((r) => resolve(process.cwd(), r.s!)));
  let n = 0;
  for (const name of names) {
    const file = join(dir(), name);
    if (!inside(file) || used.has(file)) continue;
    const age = Date.now() - ((await stat(file).catch(() => null))?.mtimeMs ?? Date.now());
    if (age < 3_600_000) continue;
    await rm(file, { force: true }).catch(() => {});
    n++;
  }
  return n;
}
