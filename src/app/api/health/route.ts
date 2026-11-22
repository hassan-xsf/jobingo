import { sqlClient } from "@/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const time = new Date().toISOString();
  try {
    await sqlClient`select 1`;
    return Response.json({ ok: true, db: "ok", time });
  } catch (err) {
    return Response.json({ ok: false, db: err instanceof Error ? err.message : String(err), time }, { status: 503 });
  }
}
