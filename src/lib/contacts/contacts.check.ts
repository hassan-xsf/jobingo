// Pure self-check: npx tsx src/lib/contacts/contacts.check.ts
import assert from "node:assert/strict";
import * as cheerio from "cheerio";
import { applyPattern, candidateEmails, inferPattern, splitName } from "./patterns";
import { mentionsCompany, parseLinkedInResult, roleQuery } from "./people";
import { atsFromUrl, siteDomain } from "./domain";
import { emailKind, extractEmails, rankEmails } from "./emails";
import { parseRobots } from "./html";

// names
assert.deepEqual(splitName("Dr. José-María García, MBA"), { first: "josemaria", last: "garcia" });
assert.deepEqual(splitName("Jane van der Berg"), { first: "jane", last: "vanderberg" });
assert.deepEqual(splitName("Sam J. Lee"), { first: "sam", last: "lee" });
assert.equal(splitName("Madonna"), null);

// patterns
assert.equal(applyPattern("{first}.{last}", "Jane", "Doe", "Acme.com"), "jane.doe@acme.com");
assert.equal(applyPattern("{f}{last}", "Jane", "Doe", "acme.com"), "jdoe@acme.com");
assert.equal(applyPattern("{first}{l}", "Jane", "Doe", "acme.com"), "janed@acme.com");
const c = candidateEmails("jane", "doe", "acme.com");
assert.ok(c.includes("jane@acme.com") && c.includes("j.doe@acme.com") && c.includes("jane_doe@acme.com"));
assert.equal(new Set(c).size, c.length);
assert.equal(inferPattern([{ email: "jdoe@acme.com", first: "jane", last: "doe" }], "acme.com"), "{f}{last}");
assert.equal(inferPattern([{ email: "bob.smith@acme.com" }, { email: "careers@acme.com" }], "acme.com"), "{first}.{last}");
assert.equal(inferPattern([{ email: "info@acme.com" }], "acme.com"), null);
assert.equal(inferPattern([{ email: "a.b@other.com" }], "acme.com"), null);

// LinkedIn parsing
const p = parseLinkedInResult(
  { url: "https://uk.linkedin.com/in/jane-doe-123?trk=x", title: "Jane Doe - Technical Recruiter - Stripe | LinkedIn", snippet: "" },
  "Stripe",
);
assert.deepEqual(p, { name: "Jane Doe", title: "Technical Recruiter", linkedinUrl: "https://www.linkedin.com/in/jane-doe-123" });
const p2 = parseLinkedInResult(
  { url: "https://www.linkedin.com/in/bob", title: "Bob Smith – Stripe | LinkedIn", snippet: "Engineering Manager at Stripe · Experience: Stripe" },
  "Stripe, Inc.",
);
assert.equal(p2?.title, "Engineering Manager");
assert.equal(parseLinkedInResult({ url: "https://www.linkedin.com/in/x", title: "Ann Lee - Recruiter - Google | LinkedIn", snippet: "" }, "Stripe"), null);
assert.equal(parseLinkedInResult({ url: "https://www.linkedin.com/company/stripe", title: "Stripe | LinkedIn", snippet: "" }, "Stripe"), null);
assert.ok(mentionsCompany("works at Acme Robotics", "Acme Robotics Inc."));
assert.ok(!mentionsCompany("works at Acme", "Acme Robotics"));
assert.match(roleQuery("Software Engineering Intern"), /university recruiter/);
assert.match(roleQuery("Senior Backend Engineer"), /engineering manager/);

// domains
assert.equal(siteDomain("careers.stripe.com"), "stripe.com");
assert.equal(siteDomain("www.acme.co.uk"), "acme.co.uk");
assert.deepEqual(atsFromUrl("https://boards.greenhouse.io/stripe/jobs/123"), { ats: "greenhouse", slug: "stripe" });
assert.deepEqual(atsFromUrl("https://job-boards.greenhouse.io/embed/job_app?for=figma&token=1"), { ats: "greenhouse", slug: "figma" });
assert.deepEqual(atsFromUrl("https://jobs.lever.co/viget/abc"), { ats: "lever", slug: "viget" });
assert.equal(atsFromUrl("https://acme.com/jobs"), null);

// emails
const html = `<a href="mailto:careers@acme.com">Jobs</a> <span>press [at] acme [dot] com</span>
  <p>Reach maria.lopez@acme.com or support@acme.com</p><script>var x="font@typefoundry.com"</script>`;
const found = extractEmails(cheerio.load(html), html, "acme.com");
assert.ok(found.includes("careers@acme.com") && found.includes("maria.lopez@acme.com") && !found.includes("font@typefoundry.com"));
assert.equal(rankEmails(found, "acme.com")[0], "careers@acme.com");
assert.equal(emailKind("support@acme.com"), "skip");
assert.equal(emailKind("jobs@acme.com"), "hiring");

// robots
const allowed = parseRobots("User-agent: *\nDisallow: /team\nAllow: /team/public", "jobingo");
assert.ok(!allowed("https://acme.com/team") && allowed("https://acme.com/team/public") && allowed("https://acme.com/about"));

console.log("contacts.check: ok");

// snippet titles: prose is rejected, "Role at Company" kept
assert.equal(parseLinkedInResult({ url: "https://www.linkedin.com/in/j", title: "Júlia Edo – PostHog | LinkedIn", snippet: "«Julia hired me at PostHog and was great" }, "PostHog")?.title, "");
assert.equal(parseLinkedInResult({ url: "https://www.linkedin.com/in/v", title: "Vee Shin – Stripe | LinkedIn", snippet: "Recruiter at Stripe · Experience" }, "Stripe")?.title, "Recruiter");
console.log("contacts.check: snippet titles ok");
assert.equal(siteDomain("r.stripe.com"), "stripe.com");
assert.equal(siteDomain("jobs.acme.co.uk"), "acme.co.uk");
assert.equal(siteDomain("stripe.com"), "stripe.com");
console.log("contacts.check: registrable domains ok");
