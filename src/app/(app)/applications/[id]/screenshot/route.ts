import { readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db, schema } from "@/db";

/** The screenshot of one of the signed-in user's applications. Only files inside ./screenshots are served. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = Number((await headers()).get("x-jobingo-user"));
  const id = Number((await params).id);
  if (!Number.isInteger(userId) || userId <= 0 || !Number.isInteger(id)) return new Response("Not found", { status: 404 });
  const [app] = await db
    .select({ screenshot: schema.applications.screenshot })
    .from(schema.applications)
    .where(and(eq(schema.applications.id, id), eq(schema.applications.userId, userId)));
  const dir = resolve(process.cwd(), "screenshots");
  const file = app?.screenshot ? resolve(process.cwd(), app.screenshot) : null;
  if (!file || !file.startsWith(dir + sep) || !file.endsWith(".png")) return new Response("Not found", { status: 404 });
  try {
    const png = await readFile(join(file));
    return new Response(new Uint8Array(png), { headers: { "content-type": "image/png", "cache-control": "private, max-age=3600" } });
  } catch {
    return new Response("Screenshot file is gone", { status: 404 });
  }
}
