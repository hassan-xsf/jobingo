// Self-check for the server-side card reader (html-boards.ts → card-reader.ts on linkedom), on card markup copied
// from the live boards (trimmed). Run: npx tsx src/lib/sources/html-boards.check.ts
import assert from "node:assert/strict";
import { HTML_BOARDS, readHtml } from "./html-boards";
import { TAB_BOARDS } from "./tab-boards";

const cfg = (id: string) => [...HTML_BOARDS.map((b) => ({ id: b.id, cfg: b.html.cfg })), ...TAB_BOARDS.map((b) => ({ id: b.id, cfg: b.tab.cfg }))].find((b) => b.id === id)!.cfg;
const brief = (html: string, url: string, id: string) => readHtml(`<html><head><title>Jobs</title></head><body>${html}</body></html>`, url, cfg(id)).jobs.map((j) => [j.title, j.company, j.location, j.url]);

// Job Bank: the whole card is one link (company inside it), relative href with ;jsessionid, a hidden "Location" label.
assert.deepEqual(
  brief(
    `<article><a href="/jobsearch/jobposting/50782553;jsessionid=D6CC.jobsearch75?source=searchresults" class="resultJobItem"><h3 class="title"><span class="new">New</span><span class="noctitle"> Web developer </span></h3>
     <ul><li class="date">November 22, 2026</li><li class="business">Starlight Trading Co., Ltd.</li><li class="location"><span class="wb-inv">Location</span> Richmond (BC)</li></ul></a>
     <a href="#favourite-popup-50782553">Save</a></article>
     <article><a href="/jobsearch/jobposting/50785202;jsessionid=D6CC.jobsearch75" class="resultJobItem"><h3><span class="noctitle">Web developer</span></h3><ul><li class="business">Davidson Canada</li><li class="location">Montréal (QC)</li></ul></a></article>`,
    "https://www.jobbank.gc.ca/jobsearch/jobsearch?searchstring=developer",
    "jobbank",
  ),
  [
    ["Web developer", "Starlight Trading Co., Ltd.", "Richmond (BC)", "https://www.jobbank.gc.ca/jobsearch/jobposting/50782553"],
    ["Web developer", "Davidson Canada", "Montréal (QC)", "https://www.jobbank.gc.ca/jobsearch/jobposting/50785202"],
  ],
);

// Jobgether: company only as the logo's alt text.
assert.deepEqual(
  brief(
    `<div><img alt="Kraken" src="/k.webp"><a href="/offer/6b04-sr-director-enterprise-risk">Sr. Director, Enterprise Risk</a><span>Just Now</span></div>
     <div><img alt="Affirm" src="/a.webp"><a href="/offer/6b05-senior-software-engineer">Senior Software Engineer</a></div>`,
    "https://jobgether.com/search-offers?keywords=engineer",
    "jobgether",
  ).map((j) => j.slice(0, 2)),
  [["Sr. Director, Enterprise Risk", "Kraken"], ["Senior Software Engineer", "Affirm"]],
);

// Jobz.pk: table-like rows with per-board selectors.
assert.deepEqual(
  brief(
    `<div class="row_container"><div class="cell1"><a href="https://www.jobz.pk/latest-jobs-at-sos-children-village_jobs-790628.html">Latest Jobs at SOS Children Village</a></div><div class="cell2"><a href="https://www.jobz.pk/sos-vacancies/">SOS Children Village of Pakistan</a></div><div class="cell_three"><div class="inner_cell"><a href="/jobs_in_karachi/">Karachi</a></div><div class="inner_cell">23-Nov-2026</div></div></div>
     <div class="row_container"><div class="cell1"><a href="https://www.jobz.pk/office-boy-job-islamabad_jobs-787990.html">Office Boy Job Islamabad</a></div><div class="cell2"><a href="/x/">Khanna Traders</a></div><div class="cell_three"><a href="/jobs_in_islamabad/">Islamabad</a></div></div>`,
    "https://www.jobz.pk/",
    "jobz",
  ).map((j) => j.slice(0, 3)),
  [["Latest Jobs at SOS Children Village", "SOS Children Village of Pakistan", "Karachi"], ["Office Boy Job Islamabad", "Khanna Traders", "Islamabad"]],
);

// OLX: classified ads without a company get the board's fallback; trailing "•" stripped from the location.
assert.deepEqual(
  brief(
    `<ul><li><article><a href="/item/architect-required-iid-1121152680"><h2>Architect Required</h2><span>Thokar Niaz Baig, Lahore•</span></a></article></li>
     <li><article><a href="/item/we-are-hiring-business-manager-iid-1121492906"><h2>Business Manager</h2></a></article></li></ul>`,
    "https://www.olx.com.pk/jobs_c4/q-manager",
    "olx",
  ).map((j) => j.slice(0, 2)),
  [["Architect Required", "Employer on OLX"], ["Business Manager", "Employer on OLX"]],
);

// Mustakbil: "Jobs at" prefix dropped; location from its byline.
assert.deepEqual(
  brief(
    `<article><h3><a href="/jobs/job/1438186">Senior Sales Manager</a></h3><p><span class="jc-byline__company"><a href="/companies/company/1">Jobs at Khwaja Group</a></span> · <span class="jc-byline__place">Lahore</span></p></article>`,
    "https://www.mustakbil.com/jobs/pakistan",
    "mustakbil",
  ),
  [["Senior Sales Manager", "Khwaja Group", "Lahore", "https://www.mustakbil.com/jobs/job/1438186"]],
);

// NJP: "by <department>" under the title.
assert.deepEqual(
  brief(
    `<div class="job-card"><div class="job-card-main"><h2><a href="https://njp.gov.pk/jobs/10573">SAC Planning Analyst</a></h2><p>by Office of the Controller General of Accounts</p><span>Contract</span></div></div>
     <div class="job-card"><div class="job-card-main"><h2><a href="https://njp.gov.pk/jobs/10574">Technical Consultant</a></h2><p>by Pakistan Reinsurance Company Limited</p></div></div>`,
    "https://njp.gov.pk/jobs/live?q=analyst",
    "njp",
  ).map((j) => j.slice(0, 2)),
  [["SAC Planning Analyst", "Office of the Controller General of Accounts"], ["Technical Consultant", "Pakistan Reinsurance Company Limited"]],
);

// Mansab: the company sits inside the title link; it comes off the title.
assert.deepEqual(
  brief(
    `<div class="job-item"><span class="tr-title"><a href="https://www.mansab.org/job/senior-finance-manager-16130">Senior Finance Manager <span> KARIM IMPEX </span></a></span><ul class="tr-list job-meta"><li>Importers</li><li>Karachi</li></ul></div>
     <div class="job-item"><span class="tr-title"><a href="https://www.mansab.org/job/nutrition-counsellor-16132">Nutrition Counsellor <span>Aga Khan Health Service</span></a></span><ul class="tr-list job-meta"><li>Health</li><li>Hyderabad</li></ul></div>`,
    "https://www.mansab.org/jobs/search?keyword=manager",
    "mansab",
  ).map((j) => j.slice(0, 3)),
  [["Senior Finance Manager", "KARIM IMPEX", "Karachi"], ["Nutrition Counsellor", "Aga Khan Health Service", "Hyderabad"]],
);

// Pakistan Jobs Bank: newspaper ads, employer taken from the title, "in Islamabad" location.
assert.deepEqual(
  brief(
    `<table><tr><td><div>22-Nov-2026 - The News</div><strong><a href="/Jobs/74786/NUML-University-Islamabad-Jobs/">NUML University Islamabad Jobs November 2026 Teaching Faculty</a></strong><div>in Islamabad</div></td></tr>
     <tr><td><strong><a href="/Jobs/74788/Relationship-Manager-Jobs/">Relationship Manager Jobs in National Bank of Pakistan November 2026</a></strong><div>in Karachi</div></td></tr>
     <tr><td><strong><a href="/Jobs/74790/PSDF-Digital-Skills/">PSDF Digital Skills Program November 2026 Apply Online</a></strong></td></tr></table>`,
    "https://www.pakistanjobsbank.com/",
    "pakjobsbank",
  ).map((j) => j.slice(1, 3)),
  [["NUML University Islamabad", "Islamabad"], ["National Bank of Pakistan", "Karachi"]], // no employer named: skipped
);

// Punjab Job Portal: table rows, department column = employer.
assert.deepEqual(
  brief(
    `<table><tr><td data-label="Job Title"><strong><a href="https://jobs.punjab.gov.pk/new_recruit/job_detail/anchor-pps-8">Anchor (pps-8)</a></strong></td><td data-label="Department">Lahore Museum</td><td data-label="Province">PUNJAB</td><td><button onclick="applyJob1('anchor-pps-8')">Apply</button></td></tr>
     <tr><td data-label="Job Title"><a href="https://jobs.punjab.gov.pk/new_recruit/job_detail/driver-12">Driver</a></td><td data-label="Department">Health Department</td><td data-label="Province">PUNJAB</td></tr></table>`,
    "https://jobs.punjab.gov.pk/new_recruit/jobs",
    "punjabjobs",
  ).map((j) => j.slice(0, 3)),
  [["Anchor (pps-8)", "Lahore Museum", "PUNJAB"], ["Driver", "Health Department", "PUNJAB"]],
);

// Taraki: React's dateTime attribute (linkedom keeps the case) still gives the posted date.
assert.deepEqual(
  readHtml(
    `<html><body><ul><li><a href="/jobs/data-engineer-postex-2">Data Engineer</a><a href="/companies/postex">PostEx</a><h3>x</h3><p><span>Lahore, Pakistan</span></p><time dateTime="2026-11-26T09:46:46.441Z">Posted 2 hours ago</time></li>
     <li><a href="/jobs/designer-mammoth">Creative Designer</a><a href="/companies/mammoth">Mammoth-AI</a></li></ul></body></html>`,
    "https://jobs.taraki.co/jobs",
    cfg("taraki"),
  ).jobs.map((j) => [j.title, j.company, j.posted]),
  [["Data Engineer", "PostEx", "2026-11-26T09:46:46.441Z"], ["Creative Designer", "Mammoth-AI", null]],
);

// APIs: only jobs located in Pakistan (both return remote/foreign jobs for a Pakistan query too).
const { parseSrSearch, parseWorkableSearch } = await import("./pk-apis");
const wk = parseWorkableSearch({
  jobs: [
    { id: "a", title: "Territory Sales Supervisor", url: "https://jobs.workable.com/view/a", location: { city: "Lahore", countryName: "Pakistan" }, company: { title: "JazzWorld", website: "www.jazz.com.pk" }, created: "2026-11-26T08:00:00Z" },
    { id: "b", title: "Remote Engineer", url: "https://jobs.workable.com/view/b", location: { countryName: "United States" }, company: { title: "Acme" } },
  ],
});
assert.deepEqual(wk.map((j) => [j.title, j.company, j.location, j.companyDomain]), [["Territory Sales Supervisor", "JazzWorld", "Lahore, Pakistan", "jazz.com.pk"]]);
const sr = parseSrSearch({
  content: [
    { id: "1", name: "Business Manager", company: { name: "Delivery Hero" }, location: { city: "Karachi", country: "pk" }, applyUrl: "https://jobs.smartrecruiters.com/DeliveryHero/1-business-manager", releasedDate: "2026-11-26T00:00:00Z" },
    { id: "2", name: "Cook", company: { name: "Accor" }, location: { city: "Dubai", country: "ae" }, applyUrl: "https://jobs.smartrecruiters.com/Accor/2-cook" },
  ],
});
assert.deepEqual(sr.map((j) => [j.title, j.location]), [["Business Manager", "Karachi, Pakistan"]]);

// NTS: admissions and aptitude tests aren't jobs; long department titles still read.
const ntsBoard = HTML_BOARDS.find((b) => b.id === "nts")!;
const long = "Govt. of the Punjab Specialized Healthcare & Medical Education Department, Nawaz Sharif Cardiology Center Rawalpindi Posts of Nurses, Technicians and Ward Staff";
assert.deepEqual(
  readHtml(`<div><div class="product-name"><a href="https://portal.nts.org.pk/Alldetail/MTAx">${long}</a></div></div><div><div class="product-name"><a href="https://portal.nts.org.pk/Alldetail/MTAy">National Aptitude Test, NAT-XII 2026</a></div></div>`, "https://www.nts.org.pk/new/projectsnew.php", ntsBoard.html.cfg)
    .jobs.filter((j) => !/admission|\bNAT\b|aptitude test/i.test(j.title))
    .map((j) => j.title),
  [long],
);

// Location-scoped boards only build URLs for the places they cover.
const q = (location: string) => ({ keywords: "react developer", location, remoteOnly: false, jobType: "any", maxAgeDays: 14, limit: 50, userId: 0 });
const urls = (id: string, loc: string) => [...HTML_BOARDS.map((b) => ({ id: b.id, u: b.html.urls })), ...TAB_BOARDS.map((b) => ({ id: b.id, u: b.tab.urls }))].find((b) => b.id === id)!.u(q(loc));
assert.equal(urls("jobbank", "Lahore, Pakistan").length, 0);
assert.ok(urls("jobbank", "Toronto, Canada")[0].includes("locationstring=Toronto"));
assert.equal(urls("olx", "Dubai, UAE").length, 0);
assert.equal(urls("olx", "Lahore")[0], "https://www.olx.com.pk/jobs_c4/q-react-developer");
assert.ok(urls("mustakbil", "Lahore, Pakistan").includes("https://www.mustakbil.com/jobs/pakistan/lahore"));
assert.equal(urls("dubizzle", "Abu Dhabi, UAE")[0], "https://abudhabi.dubizzle.com/jobs/search/?keywords=react%20developer");
assert.equal(urls("naukri", "Bangalore, India")[0], "https://www.naukri.com/react-developer-jobs-in-bangalore");
assert.equal(urls("seek", "Sydney, Australia")[0], "https://www.seek.com.au/react-developer-jobs/in-sydney");
assert.equal(urls("monster", "Lahore, Pakistan").length, 0);
assert.equal(urls("monster", "")[0], "https://www.monster.com/jobs/search?q=react%20developer&where=");
assert.equal(urls("jora", "Karachi").length, 0, "Jora closed its non-Australian sites");
assert.equal(urls("jora", "Sydney, Australia")[0], "https://au.jora.com/j?q=react%20developer&l=Sydney%2C%20Australia");
assert.equal(urls("ziprecruiter", "Austin, Texas").length, 1, "ZipRecruiter still covers the US");
assert.equal(urls("njp", "Quetta")[0], "https://njp.gov.pk/jobs/live?q=react%20developer");
assert.equal(urls("njp", "Dubai, UAE").length, 0);
assert.equal(urls("startupjobs", "Hyderabad")[0], "https://startup.jobs/locations/pakistan?q=react%20developer");
assert.equal(urls("startupjobs", "Hyderabad, India").length, 0, "Hyderabad, India is not Pakistan");

// Only links on the board itself count as that board's jobs (shared-job promotion, store.ts).
const { onBoard } = await import("./store");
assert.ok(onBoard("olx", "https://www.olx.com.pk/item/plumber-iid-1"));
assert.ok(onBoard("seek", "https://www.seek.co.nz/job/123"));
assert.ok(!onBoard("olx", "https://evil.example/olx.com.pk/item/x"), "board domain must start the hostname");
assert.ok(!onBoard("olx", "https://olx.com.pk.evil.example/item/x"));
assert.ok(!onBoard("olx", "http://www.olx.com.pk/item/x"), "https only");
assert.ok(onBoard("jooble", "https://pk.jooble.org/desc/123"), "path-only pattern + the board's home host");
assert.ok(!onBoard("jooble", "https://evil.example/desc/123"), "path-only pattern on another host");
assert.ok(!onBoard("glassdoor", "https://www.glassdoor.com/Reviews/x.htm"), "home host but not a job page");
assert.ok(onBoard("glassdoor", "https://www.glassdoor.com/job-listing/x-JV_IC1.htm"));
assert.ok(onBoard("indeed", "https://pk.indeed.com/viewjob?jk=81cda5b70a9d5a22"));
assert.ok(!onBoard("indeed", "https://indeed.com.evil.example/viewjob"), "home host must end the hostname");
assert.ok(!onBoard("remotive", "https://remotive.com/x"), "unknown source never shares");

console.log(`html-boards.check: OK (${HTML_BOARDS.length} html boards)`);
