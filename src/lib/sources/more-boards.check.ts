// Self-check for the feed factory, Pakistan boards and aggregators (shapes copied from the real pages).
// Run: npx tsx src/lib/sources/more-boards.check.ts   (live: npx tsx src/lib/sources/boards.check.ts --live)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mapLanding, nextData, parseArc, parseReed, parseSimplyHired, parseTalent, parseYc } from "./aggregators";
import { catalog } from "./catalog";
import { feedSource, jobspressoSource, parseFeed, pythonorgSource, remotefirstSource, splitLast, vuejobsSource } from "./feeds";
import { mapJooble } from "./jooble-api";
import { jsonAfter, parseBrightSpyre, parseCareerOkay, parseRozee } from "./pakistan";
import { REGIONS, type JobSource, type RawJob, type SourceQuery } from "./types";

const q: SourceQuery = { keywords: "", location: "", remoteOnly: false, jobType: "any", maxAgeDays: 0, limit: 50, userId: 0 };
const ok = (jobs: RawJob[], source: string, n: number) => {
  assert.equal(jobs.length, n, `${source}: expected ${n} jobs, got ${jobs.length}`);
  for (const j of jobs) {
    assert.equal(j.source, source);
    assert.ok(j.title && j.company && /^https?:\/\//.test(j.url), `${source}: ${JSON.stringify(j).slice(0, 200)}`);
  }
};
/** Feed sources fetch over the network; point fetch at a fixture for one call. */
async function withFetch<T>(body: string, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(body)) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}
const rss = (items: string) => `<?xml version="1.0"?><rss><channel><title>x</title>${items}</channel></rss>`;
let n = 0;
const fresh = (s: JobSource) => ({ ...s, search: (x: SourceQuery) => s.search({ ...x, keywords: x.keywords + " ".repeat(++n) }) }); // new cache key per call

// ── catalog ──
const cat = catalog({ id: "indeed", name: "Indeed", region: "global", kind: "stub", search: async () => [] });
assert.equal(new Set(cat.map((s) => s.id)).size, cat.length, "source ids are unique");
assert.ok(cat.every((s) => s.region in REGIONS && s.name && s.kind), "every source has a region, name and kind");
assert.ok(cat.filter((s) => s.region === "pk").length >= 4, "Pakistan boards present");

// ── feeds ──
assert.deepEqual(splitLast("Head of Data at Scale at Acme", " at "), ["Head of Data at Scale", "Acme"]);
const items = parseFeed(
  rss(`<item><title><![CDATA[Dev &amp; Ops]]></title><link>https://a.test/1</link><pubDate>Sun, 22 Nov 2026 15:00:00 +0000</pubDate><dc:creator><![CDATA[Acme<br>⚲&nbsp;Europe]]></dc:creator><description>&lt;p&gt;Hi&lt;/p&gt;</description></item>`) +
    `<feed><entry><title>Atom job</title><link href="https://a.test/2"/><updated>2026-11-20T00:00:00Z</updated><summary>s</summary></entry></feed>`,
);
assert.equal(items.length, 2);
assert.equal(items[0].title, "Dev & Ops");
assert.equal(items[0].date?.toISOString(), "2026-11-22T15:00:00.000Z");
assert.equal(items[0].tag("dc:creator"), "Acme<br>⚲&nbsp;Europe");
assert.equal(items[1].link, "https://a.test/2", "Atom <link href>");

const rf = await withFetch(rss(`<item><title>Recruiter at Emojipedia</title><link>https://remotefirstjobs.com/j/1</link><description>&lt;p&gt;Work&lt;/p&gt;</description></item>`), () => fresh(remotefirstSource).search(q));
ok(rf, "remotefirst", 1);
assert.deepEqual([rf[0].title, rf[0].company, rf[0].remote, rf[0].description], ["Recruiter", "Emojipedia", true, "Work"]);

const jp = await withFetch(rss(`<item><title>Software Engineer 5</title><link>https://jobspresso.co/job/x/</link><dc:creator><![CDATA[Netflix<br>⚲&nbsp;United States]]></dc:creator></item>`), () => fresh(jobspressoSource).search(q));
ok(jp, "jobspresso", 1);
assert.deepEqual([jp[0].company, jp[0].location], ["Netflix", "Remote (United States)"]);

const vj = await withFetch(rss(`<item><title><![CDATA[Senior Frontend Engineer]]></title><link>https://vuejobs.com/jobs/x</link><description><![CDATA[<p><strong>Employer:</strong> JUMBO</p> <p><strong>Location:</strong> Veghel, NL</p><p>Body</p>]]></description></item>`), () => fresh(vuejobsSource).search(q));
ok(vj, "vuejobs", 1);
assert.deepEqual([vj[0].company, vj[0].location, vj[0].remote], ["JUMBO", "Veghel, NL", false]);

const py = await withFetch(rss(`<item><title>Senior Engineer, Research Institute, Inc</title><link>https://www.python.org/jobs/1/</link><description>Detroit, Michigan, USA &lt;p&gt;Body&lt;/p&gt;</description></item>`), () => fresh(pythonorgSource).search(q));
ok(py, "pythonorg", 1);
assert.deepEqual([py[0].title, py[0].company, py[0].location], ["Senior Engineer, Research Institute", "Inc", "Detroit, Michigan, USA"]);


// A feed item without a company or a real link is dropped; filters apply.
const dropped = feedSource({ id: "t", name: "t", region: "remote", urls: ["https://t.test/feed"], map: (i) => ({ title: i.title, company: i.tag("c") }) });
const d = await withFetch(rss(`<item><title>A</title><link>https://t.test/a</link></item><item><title>B</title><link>javascript:x</link><c>Co</c></item><item><title>React dev</title><link>https://t.test/c</link><c>Co</c></item>`), () => dropped.search({ ...q, keywords: "react" }));
assert.deepEqual(d.map((j) => j.title), ["React dev"]);

// ── Pakistan ──
assert.deepEqual(jsonAfter(`<script>var apResp = {"a":"}{\\"","b":[1,{"c":2}]};</script>`, "var apResp ="), { a: '}{"', b: [1, { c: 2 }] }, "string-aware braces");
assert.equal(jsonAfter("nothing here", "var apResp ="), null);

const rozeeHtml = `<script>var apResp = ${JSON.stringify({
  response: {
    jobs: {
      sponsored: [],
      basic: [
        { jid: "1957152", title: "Senior Software Engineer, Test", company: "Veeam Software", city: "Karachi", country: "Pakistan", type: "Full Time/Permanent", created_at: "2026-11-14T04:27:31Z", description_raw: "<p>Build tests</p>", permaLink: "senior-software-engineer-test-karachi-jobs-1957152" },
        { jid: "1974108", title: "Security Engineer", company: "Gramian", city: "All Cities", country: "Pakistan", type: "Contract", created_at: "2026-11-19T08:54:29Z", permaLink: "security-engineer-jobs-1974108" },
        { jid: "1", title: "No company", permaLink: "x" },
      ],
    },
  },
})};</script>`;
const rz = parseRozee(rozeeHtml);
ok(rz, "rozee", 2);
assert.equal(rz[0].url, "https://www.rozee.pk/senior-software-engineer-test-karachi-jobs-1957152");
assert.deepEqual([rz[0].location, rz[0].jobType, rz[0].description], ["Karachi, Pakistan", "fulltime", "Build tests"]);
assert.deepEqual([rz[1].location, rz[1].jobType], ["Pakistan", "contract"], "All Cities → country only");

const bs = parseBrightSpyre(`<div typeof="JobPosting"><span property="hiringOrganization"><span property="name">Palladium Pakistan</span></span>
  <div property="title"><p><a class="btn" href="/jobs/abc">Apply Now</a><a class="text-decoration-none title-job" href="/jobs/abc">Research Associate </a></p></div>
  <span property="addressLocality">Islamabad</span><span property="employmentType">Consultancy</span><span property="datePosted">2026-11-17</span><div property="description"><p>Do research</p></div></div>
  <div typeof="JobPosting"><span property="name">X</span><span property="addressLocality">-</span></div>`);
ok(bs, "brightspyre", 1);
assert.deepEqual([bs[0].title, bs[0].url, bs[0].location, bs[0].jobType, bs[0].postedAt?.toISOString().slice(0, 10)], ["Research Associate", "https://resume.brightspyre.com/jobs/abc", "Islamabad, Pakistan", "contract", "2026-11-17"]);

const co = parseCareerOkay(`<div class="job-style1 common-post clearfix company-jobs"><div class="row"><div class="col-sm-10"><div class="job-content"> <h3> <a href="/Job/job-listings-full-stack-developer--107600">Full Stack Developer (Remote)</a> </h3>
  <p> AquaSol &nbsp;- <span class="post-stats-line"><a href="/jobs/jobs-in-lahore">Lahore, </a><a href="/jobs/jobs-in-pakistan">Pakistan</a></span></p>
  <p class="post-stats-line"> <span><em class="fa fa-calendar"></em>Nov 06,2026</span><span><em class="fa fa-briefcase"></em>Student</span><span><em class="fa fa-money"></em>50k to 750k (PKR) - Per Month</span><span><em class="fa fa-flag"></em>Full-Time Job</span> </p></div></div></div>
  <div class="row"><div class="col-sm-10"><dl class="mb-0"><dd>React, Node</dd></dl></div></div></div>`);
ok(co, "careerokay", 1);
assert.deepEqual([co[0].company, co[0].location, co[0].remote, co[0].salary, co[0].externalId, co[0].postedAt?.getDate()], ["AquaSol", "Lahore, Pakistan", true, "50k to 750k (PKR) - Per Month", "107600", 6]);

// ── aggregators ──
const tl = parseTalent(`<div data-job-id="a" data-new-id="617"><article><h2 class="JobCard_title__X32Qk">Aveva PI Software Engineer</h2><address><span class="JobCard_company__NmRol">Müller Solutions</span><span class="JobCard_location__nmTtw">Islamabad, PK</span></address>
  <p class="JobCard_snippet">We build. <a>Show more</a></p><time dateTime="2026-11-11T20:21:38Z">10 days ago</time></article></div>`, "pk.talent.com");
ok(tl, "talent", 1);
assert.deepEqual([tl[0].url, tl[0].description, tl[0].postedAt?.toISOString().slice(0, 10)], ["https://pk.talent.com/view?id=617", "We build.", "2026-11-11"]);

const next = (props: unknown) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: props } })}</script>`;
assert.equal(nextData("<html></html>"), null);
const sh = parseSimplyHired(next({ jobs: [{ jobKey: "K1", title: "Software Engineer", company: "Flex", location: "Austin, TX", remoteAttributes: ["Remote"], jobTypes: ["Part-time"], salaryInfo: "$110k", dateOnIndeed: 1772300685922, snippet: "APIs" }, { jobKey: "K2", title: "No co" }] }));
ok(sh, "simplyhired", 1);
assert.deepEqual([sh[0].url, sh[0].remote, sh[0].jobType, sh[0].salary], ["https://www.simplyhired.com/job/K1", true, "parttime", "$110k"]);

const rd = parseReed(next({ searchResults: { jobs: [{ url: "/jobs/software-engineer/57598113", jobDetail: { jobId: 57598113, jobTitle: "Software Engineer", ouName: "Clarion", displayLocationName: "London", workingOption: "remote", isFullTime: true, salaryFrom: 46885, salaryTo: 60384, displayDate: "2026-11-20T16:58:38" } }] } }));
ok(rd, "reed", 1);
assert.deepEqual([rd[0].url, rd[0].location, rd[0].remote, rd[0].salary, rd[0].jobType], ["https://www.reed.co.uk/jobs/software-engineer/57598113", "London, UK (remote)", true, "GBP 46885-60384", "fulltime"]);

const ar = parseArc(next({ arcJobs: [{ randomKey: "h", title: "Hidden", urlString: "h", company: { randomKey: null } }], externalJobs: [{ randomKey: "pzh", title: "Cluster Manager", jobType: "permanent", urlString: "bajaj-cluster-manager", postedAt: 1794679695, requiredCountries: ["IN"], company: { name: "Bajaj Finserv" }, categories: [{ name: "Figma" }] }] }));
ok(ar, "arc", 1);
assert.deepEqual([ar[0].url, ar[0].location, ar[0].description], ["https://arc.dev/remote-jobs/j/bajaj-cluster-manager-pzh", "Remote (IN)", "Skills: Figma"]);

const page = JSON.stringify({ props: { jobPostings: [{ id: 1, title: "Software Engineer  ", url: "/companies/m/jobs/x", companyName: "Method & Co", location: "Remote (US)", type: "Full-time", salaryRange: "$175K - $215K", companyBatchName: "S19" }] } });
const yc = parseYc(`<div id="app" data-page="${page.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></div>`);
ok(yc, "yc", 1);
assert.deepEqual([yc[0].title, yc[0].company, yc[0].url, yc[0].remote, yc[0].salary], ["Software Engineer", "Method & Co", "https://www.ycombinator.com/companies/m/jobs/x", true, "$175K - $215K"]);

const ld = mapLanding([{ id: 1, title: "Java Developer", url: "https://landing.jobs/at/inscale/senior-java", type: "Full-time", remote: true, published_at: "2025-02-26T09:38:38Z", gross_salary_low: 50000, gross_salary_high: 67000, currency_code: "EUR", tags: ["Java"], locations: [{ city: "Lisbon", country_code: "PT" }] }]);
ok(ld, "landingjobs", 1);
assert.deepEqual([ld[0].company, ld[0].location, ld[0].salary], ["Inscale", "Remote (Lisbon, PT)", "EUR 50000-67000/year"]);

// Jooble partner API (fixture follows its documented response; no key on the dev box): tags stripped, no-company rows dropped.
const jb = mapJooble(JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "jooble-api.json"), "utf8")).jobs);
ok(jb, "jooble-api", 1);
assert.deepEqual([jb[0].title, jb[0].location, jb[0].jobType, jb[0].url, jb[0].postedAt?.toISOString().slice(0, 10)], ["React Developer", "Lahore, Pakistan", "fulltime", "https://jooble.org/desc/-1234567890123456789", "2026-12-10"]);

console.log(`more-boards.check: OK (${cat.length} sources)`);
