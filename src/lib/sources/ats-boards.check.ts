// Self-check for the ATS board helpers and the Breezy / Recruitee / Workday / BambooHR / Teamtailor / Zoho parsers. Run: npx tsx src/lib/sources/ats-boards.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { nextSlice, pkOrRemote } from "./ats-common";
import type { RawJob } from "./types";
import { mapBamboo, withBambooDetail } from "./bamboohr";
import { mapBreezy } from "./breezy";
import { mapRecruitee } from "./recruitee";
import { parseTeamtailor } from "./teamtailor";
import { mapWorkday, withWorkdayDetail } from "./workday";
import { mapZoho } from "./zoho";

const text = (f: string) => readFileSync(join(import.meta.dirname, "fixtures", f), "utf8");
const json = (f: string) => JSON.parse(text(f));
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

// Workday CXS (S&P Global list, Salesforce detail, trimmed): "PK" code → Pakistan, relative dates, "N Locations" resolved by the detail.
const now = Date.parse("2026-12-10T12:00:00Z");
const spgi = { slug: "spgi.wd5/SPGI_Careers", name: "S&P Global", domain: "spglobal.com" };
const wd = [
  { title: "Associate, Client Support", externalPath: "/job/Islamabad-PK/Associate--Client-Support_333050-1", locationsText: "Islamabad, PK", postedOn: "Posted Yesterday" },
  { title: "Associate, Client Support (Panjiva)", externalPath: "/job/Metro-Manila-PH/Associate_333051", locationsText: "Metro Manila, PH", postedOn: "Posted 3 Days Ago" },
  { title: "Senior Software Developer", externalPath: "/job/Islamabad-PK/Senior-Software-Developer_333052", locationsText: "2 Locations", postedOn: "Posted 30+ Days Ago" },
].map((p) => mapWorkday(p, spgi, now));
assert.equal(wd[0].url, "https://spgi.wd5.myworkdayjobs.com/en-US/SPGI_Careers/job/Islamabad-PK/Associate--Client-Support_333050-1");
assert.equal(wd[0].externalId, "spgi.wd5/SPGI_Careers:333050-1");
assert.equal(wd[0].location, "Islamabad, Pakistan");
assert.deepEqual(wd.map((j) => j.postedAt?.toISOString() ?? null), ["2026-12-09T12:00:00.000Z", "2026-12-07T12:00:00.000Z", null]);
assert.deepEqual(wd.filter(pkOrRemote).map((j) => j.title), ["Associate, Client Support"]);
const wdFull = withWorkdayDetail(wd[2], {
  jobPostingInfo: { jobDescription: "<p>Build <b>data</b> pipelines.</p>", location: "Islamabad, PK", additionalLocations: ["Karachi, PK"], startDate: "2026-10-01", timeType: "Full time" },
});
assert.equal(wdFull.location, "Islamabad, Pakistan / Karachi, Pakistan");
assert.equal(wdFull.description, "Build data pipelines.");
assert.equal(wdFull.jobType, "fulltime");
assert.equal(wdFull.postedAt?.toISOString(), "2026-10-01T00:00:00.000Z");
assert.ok(pkOrRemote(wdFull), "multi-location job kept once the detail names Pakistan");

// BambooHR (GoSaaS): list has city/state only, no date; the detail adds description, date, country.
const gosaas = board("gosaas");
const bb = json("bamboohr.json").result.map((j: Parameters<typeof mapBamboo>[0]) => mapBamboo(j, gosaas));
assert.equal(bb[0].title, "Associate DevOps Engineer");
assert.equal(bb[0].url, "https://gosaas.bamboohr.com/careers/82");
assert.equal(bb[0].location, "Lahore, Punjab");
assert.equal(bb[0].jobType, "fulltime");
assert.equal(bb[3].location, "Remote", "locationType 1 = remote");
assert.ok(bb.every((j: RawJob) => pkOrRemote(j)));
const bbFull = withBambooDetail(bb[0], json("bamboohr-detail.json"), gosaas);
assert.equal(bbFull.location, "Lahore, Punjab, Pakistan");
assert.equal(bbFull.postedAt?.toISOString().slice(0, 10), "2022-08-26");
assert.ok(bbFull.description!.startsWith("GoSaaS is an Oracle partner"));

// Teamtailor RSS (Software Finder, North America host): Spokane dropped, Lahore kept; remote status.
const sf = parseTeamtailor(text("teamtailor.rss"), board("softwarefinder.na"));
assert.deepEqual(sf.map((j) => j.location), ["Spokane, United States", "Lahore, Pakistan"]);
assert.equal(sf[1].externalId, "softwarefinder.na:718306");
assert.equal(sf[1].url, "https://softwarefinder.na.teamtailor.com/jobs/718306-associate-director-demand-generation");
assert.equal(sf[1].postedAt?.toISOString(), "2026-10-12T13:10:42.000Z");
assert.ok(sf[1].description!.length > 100 && !sf[1].description!.includes("<"));
assert.deepEqual(sf.filter(pkOrRemote).map((j) => j.title), ["Associate Director, Demand Generation"]);
const fully = parseTeamtailor('<rss><item><title>QA</title><link>https://x.teamtailor.com/jobs/1-qa</link><remoteStatus>fully</remoteStatus><tt:locations></tt:locations></item></rss>', board("x"));
assert.deepEqual([fully[0].location, fully[0].remote], ["Remote", true]);

// Zoho Recruit (Tkxel): remote job with no city → "Remote"; Job_Type fills the type; tracking query dropped.
const zk = json("zoho.json").data.map((z: Parameters<typeof mapZoho>[0]) => mapZoho(z, board("tkxel")));
assert.deepEqual(zk.map((j: RawJob) => [j.title, j.location, j.jobType]), [
  ["Senior Data Engineer - Azure", "Remote", "fulltime"],
  ["Senior Computer Vision Engineer", "Lahore, Pakistan", "fulltime"],
  ["Power BI Developer Microsoft Dynamics 365/Contractor", "Remote", "contract"],
]);
assert.equal(zk[1].url, "https://jobs.tkxel.com/jobs/Careers/524295000044752016/Senior-Computer-Vision-Engineer");
assert.equal(mapZoho({ id: "1", Posting_Title: "Dev", $url: "https://a.zohorecruit.com/jobs/Careers/1/Dev", Date_Opened: "04/24/2025" }, board("a")).postedAt?.toISOString(), "2025-04-24T00:00:00.000Z");
assert.ok(zk.every((j: RawJob) => pkOrRemote(j)));

console.log("ats-boards.check ok");
