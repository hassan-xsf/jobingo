// Self-check for the job-board parsers (A4) against saved fixtures. Run: npx tsx src/lib/sources/boards.check.ts
// Live smoke test of every source: npx tsx src/lib/sources/boards.check.ts --live
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { linkedinSearchUrl, linkedinSource, parseLinkedInJobHtml, parseLinkedInSearchHtml } from "./linkedin";
import { indeedSearchUrl, indeedSource, parseIndeedJobHtml, parseIndeedSearchHtml, parseIndeedSearchResults } from "./indeed";
import { mapRemotive, remotiveSource } from "./remotive";
import { mapRemoteOk, remoteokSource } from "./remoteok";
import { mapArbeitnow, arbeitnowSource } from "./arbeitnow";
import { hnSource, parseHnComments } from "./hn";
import { mapSimplify, simplifySource } from "./simplify";
import type { JobSource, RawJob, SourceQuery } from "./types";

const dir = join(import.meta.dirname, "fixtures");
const text = (f: string) => readFileSync(join(dir, f), "utf8");
const json = (f: string) => JSON.parse(text(f));

function valid(jobs: RawJob[], source: string) {
  assert.ok(jobs.length > 0, `${source}: no jobs`);
  for (const j of jobs) {
    assert.equal(j.source, source);
    assert.ok(j.title && j.company && /^https?:\/\//.test(j.url), `${source}: bad job ${JSON.stringify(j).slice(0, 200)}`);
    assert.ok(!j.postedAt || !Number.isNaN(j.postedAt.getTime()), `${source}: bad date`);
  }
}

// LinkedIn
const li = parseLinkedInSearchHtml(text("linkedin-search.html"));
valid(li, "linkedin");
assert.equal(li[0].externalId, "4487599855");
assert.equal(li[0].title, "Software Engineer Intern - Summer 2027");
assert.equal(li[0].company, "PayPal");
assert.equal(li[0].location, "Omaha, NE");
assert.equal(li[0].url, "https://www.linkedin.com/jobs/view/4487599855");
assert.equal(li[0].jobType, "internship");
assert.equal(li[0].postedAt?.toISOString().slice(0, 10), "2026-11-05");
const lj = parseLinkedInJobHtml(text("linkedin-job.html"));
assert.equal(lj.title, "Software Engineer Intern - Summer 2027");
assert.equal(lj.company, "PayPal");
assert.ok(lj.description.length > 500 && /PayPal/.test(lj.description));
assert.equal(lj.jobType, "internship", "title beats LinkedIn's 'Full-time' tag for interns");
assert.equal(lj.applyUrl, null);
const ext = parseLinkedInJobHtml(
  `<h1 class="top-card-layout__title">X</h1><code id="applyUrl" style="display:none"><!--"https://www.linkedin.com/jobs/view/externalApply/1?url=https%3A%2F%2Fjobs%2Elever%2Eco%2Facme%2F1&urlHash=x"--></code>`,
);
assert.equal(ext.applyUrl, "https://jobs.lever.co/acme/1");
const q: SourceQuery = { keywords: "software engineer intern", location: "United States", remoteOnly: true, jobType: "internship", maxAgeDays: 7, limit: 20, userId: 1 };
const liUrl = new URL(linkedinSearchUrl(q, 10));
assert.equal(liUrl.searchParams.get("f_JT"), "I");
assert.equal(liUrl.searchParams.get("f_WT"), "2");
assert.equal(liUrl.searchParams.get("f_TPR"), "r604800");
assert.equal(liUrl.searchParams.get("start"), "10");

// Indeed
const ind = parseIndeedSearchHtml(text("indeed-search.html"));
valid(ind, "indeed");
assert.equal(ind.length, 3);
assert.equal(ind[0].url, `https://www.indeed.com/viewjob?jk=${ind[0].externalId}`);
assert.equal(ind[0].jobType, "internship");
assert.equal(ind[1].remote, true);
assert.ok(ind[0].salary && ind[0].description && !/<li/.test(ind[0].description));
assert.deepEqual(parseIndeedSearchHtml("<html>Security Check</html>"), []);
const ij = parseIndeedJobHtml(text("indeed-viewjob.html"));
assert.equal(ij.title, "Backend Engineer Intern");
assert.equal(ij.company, "Acme Robotics");
assert.equal(ij.location, "Austin, TX");
assert.equal(ij.jobType, "internship");
assert.equal(ij.applyUrl, "https://boards.greenhouse.io/acme/jobs/123");
assert.match(ij.salary ?? "", /\$30 - \$40 an hour/);
assert.match(ij.description, /Write Go and Python services/);
const sr = parseIndeedSearchResults([
  { url: "https://www.indeed.com/viewjob?jk=0123456789abcdef", title: "Data Analyst Intern - Foo Corp - Remote - Indeed.com", snippet: "Remote internship" },
  { url: "https://example.com/x", title: "Nope - Bar", snippet: "" },
  { url: "https://www.indeed.com/q-intern-jobs.html", title: "Intern Jobs - Indeed", snippet: "" },
]);
assert.equal(sr.length, 1);
assert.deepEqual([sr[0].title, sr[0].company, sr[0].location, sr[0].remote, sr[0].jobType], ["Data Analyst Intern", "Foo Corp", "Remote", true, "internship"]);
const inUrl = new URL(indeedSearchUrl(q));
assert.equal(inUrl.searchParams.get("sc"), "0kf:attr(DSQF7)jt(internship);");
assert.equal(inUrl.searchParams.get("fromage"), "7");

// Remotive / RemoteOK / Arbeitnow
const rem = mapRemotive(json("remotive.json").jobs);
valid(rem, "remotive");
assert.ok(rem.every((j) => j.remote));
assert.equal(rem[0].jobType, "parttime");
assert.equal(rem[0].postedAt?.toISOString(), "2026-11-19T14:58:42.000Z");
const rok = mapRemoteOk(json("remoteok.json"));
valid(rok, "remoteok");
assert.equal(rok.length, json("remoteok.json").length - 1, "legal notice row skipped");
const arb = mapArbeitnow(json("arbeitnow.json").data);
valid(arb, "arbeitnow");
assert.equal(arb[0].jobType, "fulltime", "Unbefristeter arbeitsvertrag = permanent");

// HN
const hn = parseHnComments(json("hn-item.json").children);
valid(hn, "hn");
const sa = hn.find((j) => j.company === "Simple Analytics")!;
assert.ok(sa, "Simple Analytics parsed");
assert.equal(sa.title, "DevOps Engineer");
assert.equal(sa.remote, true);
assert.equal(sa.applyUrl, "https://www.simpleanalytics.com/jobs/devops");
assert.ok(!hn.some((j) => j.company.startsWith("Bridge AI")), "closed posting skipped");
assert.ok(hn.find((j) => j.company === "Synteq")?.location?.includes("Austin, TX"));

// Simplify
const sim = mapSimplify(json("simplify.json"), "internship");
valid(sim, "simplify");
assert.equal(sim.length, 3, "inactive listing dropped");
assert.ok(sim.some((j) => j.remote && j.ats === "greenhouse"));

console.log("boards.check: fixtures OK");

if (process.argv.includes("--live")) {
  const live: [JobSource, Partial<SourceQuery>][] = [
    [linkedinSource, { keywords: "software engineer intern", location: "United States", jobType: "internship" }],
    [indeedSource, { keywords: "software engineer intern", location: "Remote", jobType: "internship" }],
    [remotiveSource, { keywords: "react" }],
    [remoteokSource, { keywords: "engineer" }],
    [arbeitnowSource, { keywords: "developer" }],
    [hnSource, { keywords: "engineer", remoteOnly: true }],
    [simplifySource, { keywords: "software engineer intern", jobType: "internship" }],
  ];
  for (const [src, over] of live) {
    const t = Date.now();
    try {
      const jobs = await src.search({ keywords: "", location: "", remoteOnly: false, jobType: "any", maxAgeDays: 14, limit: 20, userId: 0, ...over });
      const s = jobs[0];
      console.log(`${src.id}: ${jobs.length} jobs in ${Date.now() - t}ms; described=${jobs.filter((j) => (j.description ?? "").length > 200).length}; sample=${s ? `${s.title} @ ${s.company} (${s.location}) ${s.url}` : "-"}`);
    } catch (err) {
      console.log(`${src.id}: FAILED ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
