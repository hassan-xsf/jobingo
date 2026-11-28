import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { env } from "@/lib/env";
import { zip } from "@/lib/zip";

export const dynamic = "force-dynamic";

const DIST = join(process.cwd(), "extension", "dist");
const DEFAULT_SERVER = "http://localhost:3100";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

// GET /extension/download → the built extension as a zip, already pointed at this server (no URL to type in).
export async function GET() {
  let files: string[];
  try {
    files = walk(DIST);
  } catch {
    return new Response("The extension isn't built on this server yet. Run: node extension/build.mjs", { status: 404 });
  }
  const origin = env.APP_URL.replace(/\/+$/, "");
  const body = zip(
    files.map((f) => {
      const name = relative(DIST, f);
      const data = readFileSync(f);
      return { name, data: name.endsWith(".js") && origin !== DEFAULT_SERVER ? Buffer.from(data.toString("utf8").replaceAll(DEFAULT_SERVER, origin)) : data };
    }),
  );
  return new Response(new Uint8Array(body), {
    headers: { "content-type": "application/zip", "content-disposition": 'attachment; filename="jobingo-extension.zip"', "cache-control": "no-store" },
  });
}
