// Self-check for the Pakistani employers' career-site readers, one small fixture per ATS (trimmed from the live
// responses). Run: npx tsx src/lib/sources/pk-companies.check.ts
import assert from "node:assert/strict";
import { pkOrRemote } from "./ats-common";
import {
  COMPANIES,
  parseAfiniti,
  parseHirestream,
  parseJazz,
  parseMobilink,
  parseOracle,
  parsePinpoint,
  parseSfRss,
  parseSfXml,
  parseWorkday,
  parseZoho,
  pkCompaniesSource,
  pkLocation,
  type Company,
} from "./pk-companies";
import type { RawJob } from "./types";

const co = (name: string): Company => COMPANIES.find((c) => c.name === name)!;
const brief = (jobs: RawJob[]) => jobs.map((j) => [j.title, j.location, j.url]);
const kept = (jobs: RawJob[]) => jobs.filter(pkOrRemote).map((j) => j.title);

assert.equal(new Set(COMPANIES.map((c) => c.name)).size, COMPANIES.length, "names unique");
assert.ok(pkCompaniesSource.id === "pkcompanies" && pkCompaniesSource.region === "pk" && pkCompaniesSource.latest);

// Location clean-up: codes → names, one Pakistan, pkOnly boards get the country.
assert.equal(pkLocation("Karachi Division, Sindh, Pakis, PK", {}), "Karachi Division, Sindh, Pakistan");
assert.equal(pkLocation("Islamabad, Pak, Pakistan", {}), "Islamabad, Pakistan");
assert.equal(pkLocation("LHR Sales Office", {}), "Lahore Sales Office");
assert.equal(pkLocation("Dera Ismail Khan Branch (01)", { pkOnly: true }), "Dera Ismail Khan Branch (01), Pakistan");
assert.equal(pkLocation("", { pkOnly: true }), "Pakistan");

// Oracle HCM (UBL)
const ubl = parseOracle(co("UBL"), {
  items: [{ requisitionList: [{ Id: "2394", Title: "Science and Engineering Associate", PostedDate: "2026-03-18", PrimaryLocation: "Karachi, Sindh, Pakistan", WorkplaceType: "" }] }],
});
assert.deepEqual(brief(ubl), [["Science and Engineering Associate", "Karachi, Sindh, Pakistan", "https://ublcloud-iaanbv.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/UBL-Careers/job/2394"]]);
assert.equal(ubl[0].company, "UBL");
assert.equal(ubl[0].postedAt?.toISOString().slice(0, 10), "2026-03-18");

// SuccessFactors classic XML (Systems Ltd): city before country, multi-city pipes → commas.
const sys = parseSfXml(
  co("Systems Limited"),
  `<?xml version="1.0" encoding="UTF-8"?><Job-Listing><Job>
<JobTitle><![CDATA[AI/ML Engineer]]></JobTitle>
<Job-Description><![CDATA[<p>Systems Limited is seeking an experienced AI / ML Engineer&nbsp;on <strong>GCP</strong>.</p>]]></Job-Description>
<ReqId>7083</ReqId>
<Posted-Date>08/25/2026</Posted-Date>
<mfield1><label>Country</label><value>Pakistan</value></mfield1>
<mfield2><label>City</label><value>Multan|Islamabad|Lahore</value></mfield2>
<filter3><label>Experience Required</label><value>5-8 Years</value></filter3>
</Job></Job-Listing>`,
);
assert.deepEqual(brief(sys), [["AI/ML Engineer", "Multan, Islamabad, Lahore, Pakistan", "https://career55.sapsf.eu/career?company=systemvent&career_ns=job_listing&career_job_req_id=7083"]]);
assert.match(sys[0].description!, /^Systems Limited is seeking .* on GCP\.$/);

// SuccessFactors career-site RSS (Nestlé): location from the title's last brackets, postcode dropped.
const nes = parseSfRss(
  co("Nestlé Pakistan"),
  `<rss version='2.0'><channel><title>Nestle</title>
<item><title><![CDATA[Team Leader Utilities (Kabirwala Factory) (Kabirwala, PK, 58150)]]></title><description><![CDATA[<p>Position Snapshot</p>]]></description><pubDate>Wed, 09 Dec 2026 2:00:00 GMT</pubDate><link>https://jobdetails.nestle.com/job/Kabirwala-Team-Leader-Utilities-Kabirwala-Factory-58150/1394856133/?feedId=null&amp;utm_source=J2WRSS</link></item>
<item><title><![CDATA[Specialty Sales Executive (Columbus, OH, US, 43219)]]></title><description>x</description><pubDate>Wed, 09 Dec 2026 2:00:00 GMT</pubDate><link>https://jobdetails.nestle.com/job/Columbus-Specialty-Sales/1394856134/</link></item>
</channel></rss>`,
);
assert.deepEqual(brief(nes)[0], ["Team Leader Utilities (Kabirwala Factory)", "Kabirwala, Pakistan", "https://jobdetails.nestle.com/job/Kabirwala-Team-Leader-Utilities-Kabirwala-Factory-58150/1394856133/"]);
assert.equal(nes[0].externalId, "nestle.pk:1394856133");
assert.deepEqual(kept(nes), ["Team Leader Utilities (Kabirwala Factory)"]);

// Workday CXS (S&P Global): the "Pakistan" search also returns a Manila job, which the filter drops.
const now = Date.parse("2026-12-10T12:00:00Z");
const spg = parseWorkday(
  co("S&P Global"),
  [
    { title: "Associate, Client Support", externalPath: "/job/Islamabad-PK/Associate--Client-Support_333050-1", locationsText: "Islamabad, PK", postedOn: "Posted Yesterday" },
    { title: "Associate, Client Support (Panjiva)", externalPath: "/job/Metro-Manila-PH/Associate_333051", locationsText: "Metro Manila, PH", postedOn: "Posted 3 Days Ago" },
    { title: "Senior Software Developer", externalPath: "/job/Islamabad-PK/Senior-Software-Developer_333052", locationsText: "Islamabad, PK", postedOn: "Posted 30+ Days Ago" },
  ],
  now,
);
assert.deepEqual(brief(spg)[0], ["Associate, Client Support", "Islamabad, Pakistan", "https://spgi.wd5.myworkdayjobs.com/en-US/SPGI_Careers/job/Islamabad-PK/Associate--Client-Support_333050-1"]);
assert.deepEqual(
  spg.map((j) => j.postedAt?.toISOString() ?? null),
  ["2026-12-09T12:00:00.000Z", "2026-12-07T12:00:00.000Z", null],
);
assert.deepEqual(kept(spg), ["Associate, Client Support", "Senior Software Developer"]);

// JazzHR XML (10Pearls): date from the job id, London job dropped.
const tp = parseJazz(
  co("10Pearls"),
  `<?xml version="1.0" encoding="utf-8"?><jobs><publisher>JazzHR</publisher><company><![CDATA[10Pearls]]></company>
<job><id><![CDATA[job_20261210094203_ABCDEF]]></id><title><![CDATA[Senior Functional Consultant – Microsoft Dynamics 365]]></title><url><![CDATA[https://10pearls.applytojob.com/apply/BFhaOUnyI1/Senior-Functional-Consultant]]></url><city><![CDATA[Karachi, Lahore, Islamabad]]></city><state><![CDATA[]]></state><country><![CDATA[Pakistan]]></country><description><![CDATA[<p>About 10Pearls</p>]]></description><type><![CDATA[Full Time]]></type></job>
<job><id><![CDATA[job_20261117054425_LRRZBMW73WYWRNH2]]></id><title><![CDATA[Delivery Manager]]></title><url><![CDATA[https://10pearls.applytojob.com/apply/K9bL50C003/Delivery-Manager]]></url><city><![CDATA[London]]></city><state><![CDATA[]]></state><country><![CDATA[United Kingdom]]></country><description><![CDATA[<p>About the role.</p>]]></description></job>
</jobs>`,
);
assert.deepEqual(brief(tp)[0], ["Senior Functional Consultant – Microsoft Dynamics 365", "Karachi, Lahore, Islamabad, Pakistan", "https://10pearls.applytojob.com/apply/BFhaOUnyI1/Senior-Functional-Consultant"]);
assert.equal(tp[0].postedAt?.toISOString(), "2026-12-10T09:42:03.000Z");
assert.equal(tp[0].description, "About 10Pearls");
assert.deepEqual(kept(tp), ["Senior Functional Consultant – Microsoft Dynamics 365"]);

// Hirestream (Arbisoft)
const arb = parseHirestream(co("Arbisoft"), [
  { uuid: "2a99a09e-fd25-4da7-b4d6-16603b7f0884", title: "Product Manager", location: "Westwood Office, Lahore", is_remote: false, modified: "2026-12-02T07:29:22.078754Z" },
]);
assert.deepEqual(brief(arb), [["Product Manager", "Westwood Office, Lahore", "https://arbisoft.hirestream.io/job/view-job/2a99a09e-fd25-4da7-b4d6-16603b7f0884"]]);
assert.deepEqual(kept(arb), ["Product Manager"]);

// Pinpoint (Emumba): a remote job pinned to Dubai is not open to Pakistan.
const em = parsePinpoint(co("Emumba"), [
  { id: "551809", title: "Staff Backend Engineer", url: "https://emumba.pinpointhq.com/en/postings/8b5dd512", description: "<p>We're looking for a Staff Backend Engineer</p>", workplace_type: "hybrid", location: { name: "Islamabad, Pak", province: "Pakistan" } },
  { id: "632412", title: "Senior Software Engineer – Networking", url: "https://emumba.pinpointhq.com/en/postings/102c91e7", workplace_type: "remote", location: { name: "Dubai, UAE", province: "UAE" } },
]);
assert.deepEqual(brief(em)[0], ["Staff Backend Engineer", "Islamabad, Pakistan", "https://emumba.pinpointhq.com/en/postings/8b5dd512"]);
assert.equal(em[1].remote, true);
assert.deepEqual(kept(em), ["Staff Backend Engineer"]);

// Zoho Recruit (Tkxel): remote job with no city → "Remote".
const tk = parseZoho(co("Tkxel"), [
  { id: "524295000041052813", Posting_Title: "Senior Data Engineer - Azure", $url: "https://jobs.tkxel.com/jobs/Careers/524295000041052813/Senior-Data-Engineer-Azure?source=CareerSite", City: null, Country: null, Remote_Job: "Yes" },
  { id: "524295000044365005", Posting_Title: "Data Architect", $url: "https://jobs.tkxel.com/jobs/Careers/524295000044365005/Data-Architect?source=CareerSite", City: "Lahore", Country: "Pakistan" },
]);
assert.deepEqual(brief(tk), [
  ["Senior Data Engineer - Azure", "Remote", "https://jobs.tkxel.com/jobs/Careers/524295000041052813/Senior-Data-Engineer-Azure"],
  ["Data Architect", "Lahore, Pakistan", "https://jobs.tkxel.com/jobs/Careers/524295000044365005/Data-Architect"],
]);
assert.deepEqual(kept(tk), ["Senior Data Engineer - Azure", "Data Architect"]);

// Afiniti's own page: job rows carry the country in data-location.
const af = parseAfiniti(
  co("Afiniti"),
  `<div class="job_row row align-items-center m-0" data-location="Pakistan"><div class="col-10"><h8 class="d-block d-md-none date">11/23/2026</h8><h7 class="bold">Data Scientist II</h7><h8 class="d-block d-md-none country">Pakistan</h8></div>
   <div class="col-2"><!-- <a href="https://www.afiniti.com/job/?title=x&gnk=job&gni=old"> --><a class="cta-new-wrapper" href="https://www.afiniti.com/job/?title=2420-data-scientist-ii&gnk=job&gni=8a7885aca1f5f45201a207bb19296d39"><div></div></a></div></div>
   <div class="job_row row" data-location="Ireland"><h8 class="date">11/20/2026</h8><h7 class="bold">Account Director</h7><a href="https://www.afiniti.com/job/?title=2400-account-director&gnk=job&gni=8a7885aca1f5f45201a207bb19296000">Apply</a></div>`,
);
assert.deepEqual(brief(af)[0], ["Data Scientist II", "Pakistan", "https://www.afiniti.com/job/?title=2420-data-scientist-ii&gnk=job&gni=8a7885aca1f5f45201a207bb19296d39"]);
assert.equal(af[0].postedAt?.getDate(), 23);
assert.deepEqual(kept(af), ["Data Scientist II"]);

// Mobilink Microfinance Bank: branch names only, so ", Pakistan" is added.
const mb = parseMobilink(
  co("Mobilink Microfinance Bank"),
  `<div class="card job-profile-card m-md-2"><div class="row d-flex"><div class="col-xl-8 job-left-panel"><h2>Relationship Officer Deposit</h2>
   <div class="row"><div class="job-detail-item"><i class="fa fa-hourglass-half"></i><p class="text-center">2 Days Left</p></div>
   <div class="job-detail-item"><i class="mdi mdi-map-marker-outline"></i><p class="text-center">Dera Ismail Khan Branch (01)</p></div></div></div>
   <div class="col-xl-4 job-right-panel"><p><span><i class="fa fa-calendar"></i> Posted: 07 Dec 2026</span></p><p><span><i class="fa fa-file"></i> Job Type: Permanent</span></p>
   <a href="/Careers/Jobs/JobDetails/52411" class="btn">View Job Details</a></div></div></div>`,
);
assert.deepEqual(brief(mb), [["Relationship Officer Deposit", "Dera Ismail Khan Branch (01), Pakistan", "https://careers.mobilinkbank.com/Careers/Jobs/JobDetails/52411"]]);
assert.equal(mb[0].postedAt?.getDate(), 7);

console.log("pk-companies.check: ok");
