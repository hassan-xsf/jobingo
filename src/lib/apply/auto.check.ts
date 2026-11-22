// Self-check: npx tsx src/lib/apply/auto.check.ts
import assert from "node:assert/strict";
import { CONFIRMATION, planFromProfile, resolveTarget, type CollectedField } from "./auto";
import type { Bundle } from "./match";

const job = (url: string, applyUrl: string | null = null, externalId: string | null = null, ats: string | null = null) => ({ url, applyUrl, externalId, ats });

assert.deepEqual(resolveTarget(job("https://jobs.lever.co/viget/604491c0-61e3")), { ats: "lever", url: "https://jobs.lever.co/viget/604491c0-61e3/apply" });
assert.deepEqual(resolveTarget(job("https://jobs.lever.co/viget/604491c0-61e3/apply")), { ats: "lever", url: "https://jobs.lever.co/viget/604491c0-61e3/apply" });
assert.deepEqual(resolveTarget(job("https://jobs.ashbyhq.com/ramp/34413f8d")), { ats: "ashby", url: "https://jobs.ashbyhq.com/ramp/34413f8d/application" });
assert.deepEqual(resolveTarget(job("https://stripe.com/jobs/search?gh_jid=8172510", "https://job-boards.greenhouse.io/stripe/jobs/8172510")), {
  ats: "greenhouse",
  url: "https://job-boards.greenhouse.io/embed/job_app?for=stripe&token=8172510",
});
assert.equal(resolveTarget(job("https://boards.greenhouse.io/airbnb/jobs/123"))?.url, "https://job-boards.greenhouse.io/embed/job_app?for=airbnb&token=123");
assert.equal(resolveTarget(job("https://stripe.com/jobs/search?gh_jid=99", null, "stripe:99", "greenhouse"))?.url, "https://job-boards.greenhouse.io/embed/job_app?for=stripe&token=99");
assert.equal(resolveTarget(job("https://www.indeed.com/viewjob?jk=1")), null);
assert.equal(resolveTarget(job("https://acme.wd5.myworkdayjobs.com/x/job/1")), null);
assert.equal(resolveTarget(job("not a url")), null);

assert.ok(CONFIRMATION.test("Thank you for applying to Viget!"));
assert.ok(CONFIRMATION.test("Your application has been submitted."));
assert.ok(CONFIRMATION.test("We’ve received your application"));
assert.ok(!CONFIRMATION.test("Submit application"));

const bundle: Bundle = {
  profile: { fullName: "Ada Lovelace", email: "ada@example.org", phone: "+1 555 0100", location: "London, UK", links: { linkedin: "https://linkedin.com/in/ada" } },
  facts: { needsSponsorship: "No", workAuthorization: "Yes" },
  answers: {},
};
const f = (p: Partial<CollectedField>): CollectedField => ({ idx: 0, kind: "text", label: "", name: "", id: "", placeholder: "", type: "text", autocomplete: "", required: false, options: [], ...p });
const plan = planFromProfile(
  [
    f({ label: "First Name", required: true }),
    f({ label: "Email", type: "email", required: true }),
    f({ kind: "select", label: "Will you require sponsorship?", options: ["Yes", "No"], required: true }),
    f({ kind: "radio", label: "Gender", options: ["Male", "Female", "Decline to self-identify"] }),
    f({ kind: "checkbox", label: "I agree to the privacy policy", required: true }),
    f({ kind: "checkbox", label: "Subscribe to newsletter" }),
    f({ label: "Why do you want to work here?", kind: "textarea", required: true }),
    f({ kind: "file", label: "Resume/CV", type: "file", required: true }),
  ],
  bundle,
);
assert.equal(plan[0].value, "Ada");
assert.equal(plan[1].value, "ada@example.org");
assert.equal(plan[2].value, "No");
assert.equal(plan[3].value, "Decline to self-identify");
assert.equal(plan[4].value, "yes");
assert.equal(plan[5].value, null);
assert.equal(plan[6].value, null, "open question left for bank/AI");
assert.equal(plan[7].key, "resume");

console.log("auto.check ok");

import { snap } from "./auto";
assert.equal(snap("United States", ["Australia", "UK", "US", "Other"]), "US");
assert.equal(snap("Austin, TX, United States", ["UK", "US"]), "US");
assert.equal(snap("United Kingdom", ["UK", "US"]), "UK");
assert.equal(snap("Austin, TX, United States", ["Yes", "No"]), null);
console.log("snap ok");

import { strongMatch } from "./auto";
assert.ok(strongMatch("University of Texas", "University of Texas - Austin"));
assert.ok(!strongMatch("University of Texas", "Aalborg University"));
assert.ok(strongMatch("Austin, TX, United States", "US"));
assert.ok(strongMatch("Yes", "Yes, I am"));
assert.ok(!strongMatch("Yes", "No"));
console.log("strongMatch ok");

{
  const schools = ["Aalborg University", ...Array.from({ length: 60 }, (_, i) => `School ${i}`)];
  const p2 = planFromProfile(
    [
      f({ kind: "combobox", label: "School", options: schools }),
      f({ kind: "combobox", label: "Do you plan to work from a remote location?", options: ["Yes", "No"], required: true }),
      f({ kind: "combobox", label: "Country", options: ["UK", "US"] }),
    ],
    { ...bundle, facts: { ...bundle.facts, university: "University of Texas" }, profile: { ...bundle.profile, location: "Austin, TX, United States" } },
  );
  assert.equal(p2[0].value, "University of Texas", "typeahead keeps raw value");
  assert.equal(p2[1].value, null, "misclassified closed list goes to bank/AI");
  assert.equal(p2[2].value, "US");
  console.log("combobox plan ok");
}
