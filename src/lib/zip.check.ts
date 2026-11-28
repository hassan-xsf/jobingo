// Self-check: the zip writer's output passes Python's zipfile test and extracts byte-for-byte.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zip } from "./zip";

const dir = mkdtempSync(join(tmpdir(), "jobingo-zip-"));
try {
  const files = [
    { name: "manifest.json", data: Buffer.from('{"name":"x"}') },
    { name: "fonts/inter.woff2", data: Buffer.from([0, 1, 2, 255]) },
    { name: "popup.html", data: Buffer.from("<p>ünïcode</p>") },
  ];
  writeFileSync(join(dir, "x.zip"), zip(files));
  const py = process.platform === "win32" ? "python" : "python3";
  execFileSync(py, ["-m", "zipfile", "-t", "x.zip"], { cwd: dir });
  execFileSync(py, ["-m", "zipfile", "-e", "x.zip", "."], { cwd: dir });
  for (const f of files) assert.deepEqual(readFileSync(join(dir, f.name)), f.data, f.name);
  console.log("zip.check: OK");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
