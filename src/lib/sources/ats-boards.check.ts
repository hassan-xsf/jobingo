// Self-check for the ATS board helpers and the Breezy / Recruitee parsers. Run: npx tsx src/lib/sources/ats-boards.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { nextSlice, pkOrRemote } from "./ats-common";
import { mapBreezy } from "./breezy";
import { mapRecruitee } from "./recruitee";

const json = (f: string) => JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", f), "utf8"));
const board = (slug: string) => ({ slug, name: slug, domain: null });

// Rotation: consecutive calls walk the list and wrap; short lists come back whole.
const xs = [1, 2, 3, 4, 5];
assert.deepEqual(nextSlice("t", xs, 2), [1, 2]);
assert.deepEqual(nextSlice("t", xs, 2), [3, 4]);
assert.deepEqual(nextSlice("t", xs, 2), [5, 1]);
assert.deepEqual(nextSlice("t", xs, 2), [2, 3]);
assert.deepEqual(nextSlice("other", xs, 2), [1, 2]);
assert.deepEqual(nextSlice("t", [7], 2), [7]);
assert.deepEqual(nextSlice("t", [], 2), []);

// Pakistan or unrestricted remote only.
const keep: [string, boolean][] = [
  ["Lahore, Pakistan", false],
  ["Karachi, Sindh, Pakistan", false],
  ["Remote", true],
  ["Remote - Worldwide", true],
  ["Remote (EMEA)", true],
  ["Anywhere in the world", true],
  ["", true],
  ["Pakistan (Remote)", true],
];
const drop: [string, boolean][] = [
  ["Remote - US", true],
  ["New York, NY or Remote", true],
  ["Brazil / Argentina (Remote)", true],
  ["San Francisco, CA", false],
  ["", false],
];
for (const [location, remote] of keep) assert.ok(pkOrRemote({ location, remote }), `keep ${location}`);
for (const [location, remote] of drop) assert.ok(!pkOrRemote({ location, remote }), `drop ${location}`);

// Breezy
const bz = json("breezy.json").map((j: Parameters<typeof mapBreezy>[0]) => mapBreezy(j, board("zameen")));
assert.equal(bz[0].externalId, "zameen:471c1732b7bb01");
assert.equal(bz[0].title, "Admin Associate");
assert.equal(bz[0].company, "Zameen Media Pvt. Ltd.");
assert.equal(bz[0].location, "Lahore, Pakistan");
assert.equal(bz[0].jobType, "fulltime");
assert.equal(bz[0].remote, false);
assert.equal(bz[0].applyUrl, "https://zameen.breezy.hr/p/471c1732b7bb01-admin-associate/apply");
assert.equal(bz[0].postedAt?.toISOString().slice(0, 10), "2026-11-25");
assert.ok(pkOrRemote(bz[0]));

// Recruitee
const rc = json("recruitee.json").offers.map((o: Parameters<typeof mapRecruitee>[0]) => mapRecruitee(o, board("wizdaa")));
assert.equal(rc[0].title, "Senior Full Stack Engineer PK - Backend Focused");
assert.equal(rc[0].company, "Wizdaa");
assert.equal(rc[0].location, "Islamabad, Pakistan (Remote)");
assert.equal(rc[0].remote, true);
assert.equal(rc[0].jobType, "contract");
assert.equal(rc[0].url, "https://wizdaa.recruitee.com/o/senior-full-stack-engineer-pk-backend-focused");
assert.equal(rc[0].postedAt?.toISOString(), "2026-11-24T17:47:57.000Z");
assert.ok(rc[0].description.length > 50);
assert.ok(pkOrRemote(rc[0]));
assert.ok(!pkOrRemote(rc[1]), "LATAM-only remote job is dropped");

console.log("ats-boards.check ok");
