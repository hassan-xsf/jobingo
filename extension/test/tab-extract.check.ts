// Self-check for the real-browser card reader (src/lib/sources/card-reader.ts), in Chromium, on card markup copied from
// the live boards (trimmed). Run: npx tsx extension/test/tab-extract.check.ts
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { TAB_BOARDS } from "@/lib/sources/tab-boards";
import { extractJobs, type TabResult } from "@/lib/sources/card-reader";

const cfg = (id: string) => TAB_BOARDS.find((b) => b.id === id)!.tab.cfg;
const browser = await chromium.launch();
async function read(url: string, html: string, c = cfg("glassdoor"), title = "Jobs"): Promise<TabResult> {
  const page = await browser.newPage();
  await page.route("**/*", (r) => (r.request().isNavigationRequest() ? r.fulfill({ body: `<html><head><title>${title}</title></head><body>${html}</body></html>`, contentType: "text/html" }) : r.abort()));
  await page.addInitScript("window.__name = (f) => f"); // tsx helper; the extension bundle has none
  await page.goto(url);
  const r = await page.evaluate(extractJobs, c);
  await page.close();
  return r;
}
const brief = (r: TabResult) => r.jobs.map((j) => [j.title, j.company, j.location]);

try {
  // Glassdoor: link text = title, employer class, trailing rating stripped.
  let r = await read(
    "https://www.glassdoor.com/Job/x.htm",
    `<ul><li class="JobsList_jobListItem"><div class="EmployerProfile_employerName">Booz Allen Hamilton 3.9</div><a class="JobCard_jobTitle" href="/job-listing/ar-engineer-booz-JV_KO0.htm?jl=1">AR Software Engineer</a><div class="JobCard_location">Lorton, VA</div></li>
     <li class="JobsList_jobListItem"><div class="EmployerProfile_employerName">AuraOne</div><a class="JobCard_jobTitle" href="/job-listing/junior-se-JV_KO1.htm?jl=2">Junior Software Engineer</a><div class="JobCard_location">Remote</div></li></ul>`,
  );
  assert.equal(r.state, "ok");
  assert.deepEqual(brief(r), [["AR Software Engineer", "Booz Allen Hamilton", "Lorton, VA"], ["Junior Software Engineer", "AuraOne", "Remote"]]);

  // Jooble: company in data-test-name; tracking query stripped from the job url.
  r = await read(
    "https://pk.jooble.org/SearchResult?ukw=x",
    `<ul><li><div data-test-name="_jobCard"><h2><a class="job_card_link" href="https://pk.jooble.org/desc/684928?ckey=se&pos=1">Software Engineering Intern</a></h2><p data-test-name="_companyName">Devsinc</p><div class="caption">Lahore</div></div></li>
     <li><div data-test-name="_jobCard"><h2><a href="https://pk.jooble.org/desc/-477362?ckey=se&pos=2">AI Engineer</a></h2><p data-test-name="_companyName">Arbisoft</p></div></li></ul>`,
    cfg("jooble"),
  );
  assert.deepEqual(brief(r), [["Software Engineering Intern", "Devsinc", ""], ["AI Engineer", "Arbisoft", ""]]);
  assert.equal(r.jobs[0].url, "https://pk.jooble.org/desc/684928");

  // NaukriGulf: class "info-org", company link "-jobs-cid-", location class "info-loc".
  r = await read(
    "https://www.naukrigulf.com/software-engineer-jobs",
    `<div class="ng-box srp-tuple"><a href="https://www.naukrigulf.com/software-engineer-jobs-in-dubai-uae-in-dicetek-jid-201126000066" class="info-position"><p class="designation-title">Software Engineer-Murex Datamart</p></a><a class="info-org" href="https://www.naukrigulf.com/dicetek-llc-jobs-cid-30780">Dicetek LLC</a><ul><li class="info-loc"><span>Dubai - United Arab Emirates (UAE)</span></li></ul></div>`,
    cfg("naukrigulf"),
  );
  assert.deepEqual(brief(r), [["Software Engineer-Murex Datamart", "Dicetek LLC", "Dubai - United Arab Emirates (UAE)"]]);

  // Wellfound: one company header above several job rows; a "text-brand-…" job link isn't the company; buttons ignored.
  r = await read(
    "https://wellfound.com/role/r/software-engineer",
    `<div class="mb-6"><div data-testid="startup-header"><a href="/company/vested"><img alt=""></a><a href="/company/vested"><h2>Vested Finance</h2></a></div>
       <div><a class="text-brand-burgandy" href="/jobs/4981464-software-engineer">Software Engineer</a><span>Remote only</span><button data-test="Button">Save</button></div>
       <div><a class="text-brand-burgandy" href="/jobs/4875063-junior-qa-engineer">Junior QA Engineer</a><button>Save</button></div></div>
     <div class="mb-6"><div data-testid="startup-header"><a href="/company/prompt"><h2>The Prompt Academy</h2></a></div><div><a class="text-brand-burgandy" href="/jobs/4372312-software-engineer">Software Engineer</a></div></div>`,
    cfg("wellfound"),
  );
  assert.deepEqual(
    r.jobs.map((j) => [j.title, j.company]),
    [["Software Engineer", "Vested Finance"], ["Junior QA Engineer", "Vested Finance"], ["Software Engineer", "The Prompt Academy"]],
  );
  assert.ok(r.jobs.every((j) => j.location !== "Save"));

  // ZipRecruiter: cards have no job link; JSON-LD ItemList gives name + url, the card gives the company.
  r = await read(
    "https://www.ziprecruiter.com/jobs-search?search=x",
    `<script type="application/ld+json">${JSON.stringify({ "@type": "ItemList", itemListElement: [{ "@type": "ListItem", name: "AI Engineer", url: "https://www.ziprecruiter.com/c/INFO-ORIGIN/Job/AI-Engineer/-in-Remote,US?jid=2ee" }] })}</script>
     <ul><li><article data-testid="job-card-7V"><button aria-label="View AI Engineer"></button><h2>AI Engineer</h2><a href="/co/INFO-ORIGIN/Jobs">INFO ORIGIN INC</a><p>Remote</p></article></li></ul>`,
    cfg("ziprecruiter"),
  );
  assert.deepEqual(brief(r), [["AI Engineer", "INFO ORIGIN INC", ""]]);
  assert.equal(r.jobs[0].url, "https://www.ziprecruiter.com/c/INFO-ORIGIN/Job/AI-Engineer/-in-Remote,US");

  // JobStreet: empty overlay link titled by aria-labelledby; same job linked twice with different tracking params.
  r = await read(
    "https://my.jobstreet.com/software-engineer-jobs",
    `<article><a href="/job/95667394?type=standard#sol=1" aria-labelledby="job-title-95667394"></a><h3><a id="job-title-95667394" href="/job/95667394?type=standard&origin=x">Junior Software Engineer</a></h3><a data-automation="jobCompany" href="/companies/tokio">Tokio Marine</a><span data-automation="jobLocation">Kuala Lumpur</span></article>`,
    cfg("jobstreet"),
  );
  assert.deepEqual(brief(r), [["Junior Software Engineer", "Tokio Marine", "Kuala Lumpur"]]);

  // A card without a company never borrows its neighbour's.
  r = await read(
    "https://www.gulftalent.com/jobs/search",
    `<div><div><a href="https://www.gulftalent.com/uae/jobs/civil-inspector-660080">Civil Inspector</a><a href="/companies/j10">J10 Consulting</a></div><div><a href="https://www.gulftalent.com/bahrain/jobs/private-nurse-660011">Private Nurse</a></div></div>`,
    cfg("gulftalent"),
  );
  assert.deepEqual(r.jobs.map((j) => j.title), ["Civil Inspector"]);

  // HiringCafe: per-board selectors.
  r = await read(
    "https://hiringcafe.com/classic",
    `<div data-quick-job-card="true"><a href="https://hiringcafe.com/job/software-engineer-adaptify-j4cm">Job Posting</a><span class="w-full font-bold line-clamp-2">Software Engineer</span><span class="line-clamp-3 font-light"><span class="font-bold">Adaptify</span>: SEO platform</span></div>`,
    cfg("hiringcafe"),
  );
  assert.deepEqual(r.jobs.map((j) => [j.title, j.company]), [["Software Engineer", "Adaptify"]]);

  // JSON-LD JobPosting is read too.
  r = await read("https://example.test/job", `<script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Data Engineer", url: "https://example.test/j/1", hiringOrganization: { name: "Acme" }, jobLocationType: "TELECOMMUTE" })}</script>`, { link: "/nothing/" });
  assert.deepEqual(brief(r), [["Data Engineer", "Acme", "Remote"]]);

  // Walls: login (password field or /login path) and bot checks are reported, not "empty".
  assert.equal((await read("https://www.linkedin.com/authwall?x=1", `<form><input type="password"></form>`, cfg("linkedin-signed-in"))).state, "login");
  assert.equal((await read("https://www.glassdoor.com/x", `<p>wait</p>`, cfg("glassdoor"), "Just a moment...")).state, "challenge");
  assert.equal((await read("https://www.dice.com/jobs", `<p>No results</p>`, cfg("dice"))).state, "empty");

  // Every board builds search URLs; location-specific boards skip queries they don't cover.
  const q = { keywords: "react developer, backend", location: "Lahore, Pakistan", remoteOnly: false, jobType: "any", maxAgeDays: 14, limit: 50, userId: 0 };
  for (const b of TAB_BOARDS) for (const u of b.tab.urls(q)) assert.ok(/^https:\/\//.test(u), `${b.id}: ${u}`);
  assert.deepEqual(TAB_BOARDS.find((b) => b.id === "jobstreet")!.tab.urls(q), [], "JobStreet only for SE Asia");
  assert.deepEqual(TAB_BOARDS.find((b) => b.id === "ziprecruiter")!.tab.urls(q), [], "ZipRecruiter only for US/Canada");
  assert.ok(TAB_BOARDS.find((b) => b.id === "jooble")!.tab.urls(q)[0].startsWith("https://pk.jooble.org/"), "Jooble country site");

  console.log(`tab-extract.check: OK (${TAB_BOARDS.length} tab boards)`);
} finally {
  await browser.close();
}
