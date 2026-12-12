import assert from "node:assert/strict";
import { fingerprint, guessJobType, normalizeRawJob } from "./normalize";

// Same job across sources collapses.
assert.equal(fingerprint("Stripe, Inc.", "Software Engineer, Intern", "Remote - US"), fingerprint("stripe", "Software Engineer Intern", "Remote (United States)"));
assert.equal(fingerprint("Acme LLC", "Backend Engineer (m/f/d)", "Berlin"), fingerprint("Acme", "Backend Engineer", "Berlin, Germany"));
// Seniority is kept.
assert.notEqual(fingerprint("Acme", "Senior Backend Engineer", "Berlin"), fingerprint("Acme", "Backend Engineer", "Berlin"));
// Different city differs.
assert.notEqual(fingerprint("Acme", "Engineer", "Berlin"), fingerprint("Acme", "Engineer", "Munich"));

assert.equal(guessJobType("Software Engineering Intern"), "internship");
assert.equal(guessJobType("Data Analyst", "This is a full-time role"), "fulltime");
assert.equal(guessJobType("Engineer"), "unknown");
assert.equal(guessJobType("Engineer", `${"x ".repeat(400)}Benefits: health insurance, 401(k)`), "fulltime", "benefits past the first 600 chars");
assert.equal(guessJobType("Engineer", "This is a 6-month contract with a possible extension"), "contract");
assert.equal(guessJobType("Engineer", "Must be a permanent resident"), "unknown");

const n = normalizeRawJob({
  source: "lever",
  url: " https://jobs.lever.co/x/1 ",
  title: "  Frontend   Intern ",
  company: "Viget",
  location: "Remote",
  description: "x".repeat(30_000),
  postedAt: new Date("invalid"),
  companyDomain: "WWW.Viget.com",
});
assert.equal(n.title, "Frontend Intern");
assert.equal(n.url, "https://jobs.lever.co/x/1");
assert.equal(n.description!.length, 20_000);
assert.equal(n.remote, true);
assert.equal(n.jobType, "internship");
assert.equal(n.postedAt, null);
assert.equal(n.companyDomain, "viget.com");
console.log("normalize.check ok");
