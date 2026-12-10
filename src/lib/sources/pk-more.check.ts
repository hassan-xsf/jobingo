// Self-check for the Pakistani boards in pk-more.ts and the PK htmlBoard entries added with them, on markup copied
// from the live sites (trimmed). Run: npx tsx src/lib/sources/pk-more.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HTML_BOARDS, readHtml } from "./html-boards";
import { parseBebee, parseBpsc, parseWpPosts } from "./pk-more";

const fx = (f: string) => readFileSync(join(import.meta.dirname, "fixtures", f), "utf8");
const pick = (j: { title: string; company: string; location?: string | null; url: string }) => [j.title, j.company, j.location, j.url];

// JobsAlert: employer from the ad title, city when the title names one.
const wp = parseWpPosts("jobsalert", JSON.parse(fx("jobsalert-wp.json")));
assert.deepEqual(wp.map(pick), [
  ["Join Embarkation Headquarters Karachi Jobs 2026 Latest Advertisement", "Embarkation Headquarters Karachi", "Karachi", "https://jobsalert.pk/embarkation-headquarters-karachi-jobs-apply-last-date/32222"],
  ["Station Supply Depot ASC Jhelum Jobs 2026 Pak Army Latest Civilian", "Station Supply Depot ASC Jhelum", "Jhelum", "https://jobsalert.pk/pak-army-civilian-jobs-garrison-headquarters-bahawalpur-cantt/83100"],
]);
assert.ok(wp[0].description!.includes("Embarkation Headquarters") && wp[0].postedAt?.toISOString().startsWith("2026-12-09"));
const co = (title: string) => parseWpPosts("x", [{ id: 1, link: "https://x/1", title: { rendered: title } }])[0].company;
assert.equal(co("Manager (Ship Electric) Jobs in Karachi Shipyard and Engineering Works 2026 Current Openings"), "Karachi Shipyard and Engineering Works");
assert.equal(co("IT Jobs at PITB December 2026"), "PITB");

// beBee: job fields from the card's data-voice-* attributes.
const bb = parseBebee(fx("bebee.html"));
assert.deepEqual(
  bb.map((j) => j.title + " | " + j.company),
  ["Senior Manager – Procurement | HRSI Careers", "Commercial Architectural Drafter — AutoCAD Permit & Construction Document Sets | Across Clocks"],
);
assert.ok(bb.every((j) => /^https:\/\/bebee\.com\/pk\/jobs\/[^/]+--/.test(j.url) && j.location && j.postedAt));

// BPSC: posts under each department of a consolidated advertisement; the notices table above is skipped.
const bp = parseBpsc(fx("bpsc.html"));
assert.deepEqual(
  bp.map((j) => [j.title, j.company]),
  [
    ["Speech Therapist", "Social Welfare Department, Govt. of Balochistan"],
    ["Sub-Divisional Officer / Assistant Director (Civil) (B-17)", "Communication Works, Physical Planning & Housing Department, Govt. of Balochistan"],
    ["Sub-Divisional Officer / Assistant Director (Mechanical) (B-17)", "Communication Works, Physical Planning & Housing Department, Govt. of Balochistan"],
  ],
);
assert.equal(new Set(bp.map((j) => j.url)).size, 3);
assert.equal(bp[0].postedAt?.toISOString().slice(0, 10), "2026-12-09");

// htmlBoard entries: card markup trimmed from the live pages.
const cfg = (id: string) => HTML_BOARDS.find((b) => b.id === id)!.html.cfg;
const brief = (id: string, url: string, html: string) => readHtml(`<html><head><title>Jobs</title></head><body>${html}</body></html>`, url, cfg(id)).jobs.map(pick);

assert.deepEqual(
  brief(
    "trabajo",
    "https://pk.trabajo.org/jobs",
    `<ul><li class="nf-job" data-url="https://pk.trabajo.org/job-3773-96a497cc7b9adb9cf2b230a626b1d4b4"><div class="serp-row-1"><span class="to-avatar">I</span><div><h3 class="serp-row-title"><a href="https://pk.trabajo.org/job-3773-96a497cc7b9adb9cf2b230a626b1d4b4">Assistant Manager Production</a></h3><div class="serp-card-meta-row"><span class="serp-meta-line"><a href="/company/interwood-mobel" class="to-company-link">Interwood Mobel</a><span class="serp-meta-sep">, </span><span class="serp-meta-location">Lahore</span></span></div></div></div><p><span>New</span><span>Full-time</span></p></li>
     <li class="nf-job"><div><h3><a href="https://pk.trabajo.org/job-3773-3430b4320517fe2a70104577cc7a0de0">Expert Business Analyst</a></h3><div><span><a href="/company/jazzworld" class="to-company-link">JazzWorld</a><span class="serp-meta-location">Islamabad</span></span></div></div></li></ul>`,
  ),
  [
    ["Assistant Manager Production", "Interwood Mobel", "Lahore", "https://pk.trabajo.org/job-3773-96a497cc7b9adb9cf2b230a626b1d4b4"],
    ["Expert Business Analyst", "JazzWorld", "Islamabad", "https://pk.trabajo.org/job-3773-3430b4320517fe2a70104577cc7a0de0"],
  ],
);

// Jobomas: the WhatsApp share link carries the job URL encoded and must not count as a second job link.
assert.deepEqual(
  brief(
    "jobomas",
    "https://pk.jobomas.com/Trabajo-Pais-Pakistan",
    `<ul><li><article data-aviso-id="400006384"><div><h3><a href="/software-development-intern_iid_400006384">Software Development Intern</a><span>New</span></h3><p>Haris Shahzad</p></div><dl><div><dt>By location</dt><dd>Lahore</dd></div></dl>
     <a href="https://wa.me/?text=Software%20Development%20Intern%0Ahttps%3A%2F%2Fpk.jobomas.com%2Fsoftware-development-intern_iid_400006384">Share</a></article></li>
     <li><article><h3><a href="/accountant_iid_400006853">Accountant</a></h3><p>Firco International</p><dl><dd>Karachi</dd></dl><a href="/accountant_iid_400006853#contacto">See contact details</a></article></li></ul>`,
  ),
  [
    ["Software Development Intern", "Haris Shahzad", "Lahore", "https://pk.jobomas.com/software-development-intern_iid_400006384"],
    ["Accountant", "Firco International", "Karachi", "https://pk.jobomas.com/accountant_iid_400006853"],
  ],
);

assert.deepEqual(
  brief(
    "jobsbazaar",
    "https://www.jobsbazaar.pk/",
    `<div class="jb-jobs"><article class="jb-job"><div class="jb-job-logo">P<img src="x.png" alt="Pakistan Civil Aviation Authority logo"></div><div class="jb-job-body"><h3 class="jb-job-title"><a href="https://www.jobsbazaar.pk/job/pakistan-civil-aviation-authority-jobs-2026-assistant-director-eg-01-ots-online-apply">Pakistan Civil Aviation Authority Jobs 2026 – Assistant Director (EG-01) | OTS Online Apply</a></h3><div class="jb-meta"><span class="jb-org"><i class="fa"></i>Pakistan Civil Aviation Authority</span> <span><i class="fa"></i>Karachi</span> <span>Last date 21 Dec 2026</span></div><div class="jb-tags"><a class="jb-tag" href="https://www.jobsbazaar.pk/tag/1027-engineer">Engineer</a></div></div></article>
     <article class="jb-job"><h3><a href="https://www.jobsbazaar.pk/job/khushal-khan-khattak-university-jobs-2026-faculty-required-apply-online">Khushal Khan Khattak University Jobs 2026 – Faculty Required</a></h3><div class="jb-meta"><span class="jb-org">Khushal Khan Khattak University Karak</span> <span>Karak</span></div></article></div>`,
  ),
  [
    ["Pakistan Civil Aviation Authority Jobs 2026 – Assistant Director (EG-01) | OTS Online Apply", "Pakistan Civil Aviation Authority", "Karachi", "https://www.jobsbazaar.pk/job/pakistan-civil-aviation-authority-jobs-2026-assistant-director-eg-01-ots-online-apply"],
    ["Khushal Khan Khattak University Jobs 2026 – Faculty Required", "Khushal Khan Khattak University Karak", "Karak", "https://www.jobsbazaar.pk/job/khushal-khan-khattak-university-jobs-2026-faculty-required-apply-online"],
  ],
);

// Jobz.pk is Cloudflare-walled for servers: only the extension reads it.
assert.equal(HTML_BOARDS.find((b) => b.id === "jobz")!.browserOnly, true);
assert.ok(!HTML_BOARDS.some((b) => b.id === "jobsalert"), "jobsalert moved to pk-more.ts (WordPress API)");

console.log("pk-more.check: ok");
