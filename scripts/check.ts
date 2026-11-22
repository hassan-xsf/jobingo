import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// npm run check [-- --no-tsc]   runs every *.check.ts self-test (AI_MOCK=true), then tsc --noEmit.

const ROOT = process.cwd();
const DIRS = ["src", "extension", "worker", "scripts"];
const SKIP = new Set(["node_modules", "dist", ".next"]);

function find(dir: string, out: string[] = []): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) find(p, out);
    else if (name.endsWith(".check.ts")) out.push(p);
  }
  return out;
}

const files = DIRS.flatMap((d) => find(join(ROOT, d))).sort();
const tsx = join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");
const rows: { file: string; ok: boolean; ms: number; tail: string }[] = [];

for (const f of files) {
  const t = Date.now();
  const r = spawnSync(tsx, [f], { cwd: ROOT, env: { ...process.env, AI_MOCK: "true" }, encoding: "utf8", shell: process.platform === "win32", timeout: /live\.check/.test(f) ? 360_000 : 180_000 });
  const ok = r.status === 0;
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  rows.push({ file: relative(ROOT, f).replace(/\\/g, "/"), ok, ms: Date.now() - t, tail: ok ? "" : out.split("\n").slice(-15).join("\n") });
  console.log(`${ok ? "PASS" : "FAIL"}  ${rows.at(-1)!.file}  ${((Date.now() - t) / 1000).toFixed(1)}s`);
}

for (const r of rows.filter((r) => !r.ok)) console.log(`\n── ${r.file} ──\n${r.tail}`);
const failed = rows.filter((r) => !r.ok).length;
console.log(`\n${rows.length - failed}/${rows.length} checks passed`);

let tscOk = true;
if (!process.argv.includes("--no-tsc")) {
  console.log("\ntsc --noEmit …");
  const r = spawnSync(join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc"), ["--noEmit"], {
    cwd: ROOT,
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: "inherit",
  });
  tscOk = r.status === 0;
  console.log(tscOk ? "tsc: ok" : "tsc: FAILED");
}

process.exit(failed || !tscOk ? 1 : 0);
