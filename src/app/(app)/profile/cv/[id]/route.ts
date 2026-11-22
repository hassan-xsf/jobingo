import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return new Response("Not found", { status: 404 });
  const [cv] = await db
    .select({ filename: schema.cvs.filename, mime: schema.cvs.mime, content: schema.cvs.content })
    .from(schema.cvs)
    .where(and(eq(schema.cvs.id, id), eq(schema.cvs.userId, userId)));
  if (!cv) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(cv.content), {
    headers: {
      "content-type": cv.mime,
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(cv.filename)}`,
      "x-content-type-options": "nosniff",
    },
  });
}
