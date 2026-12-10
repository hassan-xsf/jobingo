// Self-check for the remote boards (fixtures trimmed from the real pages).
// Run: npx tsx src/lib/sources/remote-boards.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { agoToDate, mapGetOnBoard, parseCryptoJobsList, parseRemoteLeaf, parseRemoteYeah, parseRocketship, REMOTE_BOARDS } from "./remote-boards";
import type { RawJob } from "./types";

const fx = (name: string) => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");
const ok = (jobs: RawJob[], source: string, n: number) => {
  assert.equal(jobs.length, n, `${source}: expected ${n} jobs, got ${jobs.length}`);
  for (const j of jobs) {
    assert.equal(j.source, source);
    assert.equal(j.remote, true);
    assert.ok(j.title && j.company && /^https:\/\//.test(j.url) && /^Remote|remote/.test(j.location ?? ""), `${source}: ${JSON.stringify(j).slice(0, 200)}`);
  }
};

assert.equal(new Set(REMOTE_BOARDS.map((s) => s.id)).size, REMOTE_BOARDS.length, "ids unique");
assert.ok(REMOTE_BOARDS.every((s) => s.region === "remote" && s.latest), "remote region, crawlable");

const rr = parseRocketship(fx("remoterocketship.html"));
ok(rr, "remoterocketship", 2); // the job without a company is dropped
assert.deepEqual([rr[0].url, rr[0].applyUrl, rr[0].location], ["https://www.remoterocketship.com/company/zoneandco/jobs/senior-full-stack-engineer-worldwide-remote/", "https://boards.greenhouse.io/zonecompanysoftwareconsultingllc/jobs/5503748008", "Remote"]);
assert.equal(rr[1].location, "Remote (Kazakhstan)");
assert.match(rr[0].description ?? "", /Skills: .*React/);

const ry = parseRemoteYeah(fx("remoteyeah.html"));
ok(ry, "remoteyeah", 2);
assert.deepEqual([ry[0].title, ry[0].company, ry[0].location, ry[0].postedAt?.toISOString()], ["Senior Back-End Engineer (Python)", "Remote People", "Remote (Asia, China)", "2026-12-10T15:02:17.000Z"]);
assert.equal(ry[1].postedAt, null, "featured cards carry no date");

const now = Date.parse("2026-12-10T12:00:00Z");
assert.equal(agoToDate("1 day, 18 hours ago", now)?.toISOString(), "2026-12-08T18:00:00.000Z");
assert.equal(agoToDate("yesterday", now), null);
const rl = parseRemoteLeaf(fx("remoteleaf.html"), now);
ok(rl, "remoteleaf", 2);
assert.deepEqual([rl[0].title, rl[0].company, rl[0].location, rl[0].applyUrl, rl[0].jobType, rl[0].postedAt?.toISOString()], ["Solutions Architect, Tokenization", "OpenZeppelin", "Remote", "https://openzeppelin.com/careers/opening?gh_jid=8228529003", "fulltime", "2026-12-10T02:11:00.000Z"]);

const gob = mapGetOnBoard(JSON.parse(fx("getonbrd.json")).data);
ok(gob, "getonbrd", 1); // remote_local (same-country remote) is dropped
assert.deepEqual([gob[0].company, gob[0].salary, gob[0].jobType], ["Alluxi", "USD 1500-2500/month", "fulltime"]);

const cj = parseCryptoJobsList(fx("cryptojobslist.html"));
ok(cj, "cryptojobslist", 3);
assert.deepEqual(cj.map((j) => j.location), ["Remote - USA", "Krakow, Poland or remote", "Remote"]);
assert.equal(cj[2].salary, "USD 100000-160000/year");

console.log("remote-boards.check: OK");
