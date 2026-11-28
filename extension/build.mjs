// node extension/build.mjs → extension/dist (Load unpacked from there)
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
await build({
  entryPoints: ["background", "content", "main-world", "popup"].map((n) => join(here, "src", `${n}.ts`)),
  outdir: dist,
  bundle: true,
  format: "iife",
  target: "chrome120",
  alias: { "@": join(here, "..", "src") },
  logLevel: "warning",
});
for (const f of ["manifest.json", "src/popup.html", "fonts", "icons"]) cpSync(join(here, f), join(dist, f.replace("src/", "")), { recursive: true });
console.log("extension built →", dist);
