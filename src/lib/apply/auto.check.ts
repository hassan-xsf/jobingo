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

// ── QA regressions: country-aware work auth, EEO / links never to AI ──
import { askAi } from "./auto";
{
  const pk: Bundle = { ...bundle, profile: { ...bundle.profile, location: "Lahore, Pakistan" }, facts: { workAuthCountries: "Pakistan", needsSponsorship: "Yes", salaryExpectation: "PKR 600k" } };
  const p3 = planFromProfile(
    [
      f({ kind: "select", label: "Are you legally authorized to work in the United States?", options: ["Yes", "No"], required: true }),
      f({ kind: "radio", label: "Will you now or in the future require visa sponsorship?", options: ["Yes", "No"], required: true }),
      f({ kind: "select", label: "Are you authorized to work in the country this role is based in?", options: ["Yes", "No"], required: true }),
      f({ label: "Desired salary", required: true }),
      f({ kind: "radio", label: "Gender", options: ["Man", "Woman"], required: true }),
      f({ label: "Twitter URL", required: true }),
      f({ kind: "select", label: "Country of residence", options: ["USA", "United Kingdom", "Canada", "Other"], required: true }),
    ],
    pk,
    "Remote, US",
  );
  assert.equal(p3[0].value, "No", "PK-only auth answers No to a US question");
  assert.equal(p3[1].value, "Yes", "needs sponsorship for a US job");
  assert.equal(p3[2].value, "No", "job location decides the country");
  assert.equal(p3[3].value, "PKR 600k", "salaryExpectation fact used");
  assert.equal(p3[4].value, null, "no decline option: left empty");
  assert.equal(askAi(p3[4]), false, "EEO never goes to AI");
  assert.equal(askAi({ ...p3[0], value: null }), false, "work authorization never goes to AI");
  assert.equal(askAi(p3[5]), false, "link fields never go to AI");
  assert.equal(askAi({ field: f({ label: "Why do you want to join?", required: true }), key: null, value: null, source: "profile" }), true);
  assert.equal(p3[6].value, "Other", "unlisted country: Other");
  const unknownJob = planFromProfile([f({ kind: "select", label: "Are you legally authorized to work in the country where this job is located?", options: ["Yes", "No"], required: true })], pk, "");
  assert.equal(unknownJob[0].value, null, "never default Yes");
  console.log("work auth plan ok");
}

// ── Browser: checkbox groups, hidden required selects, typeahead, in-page verification (QA: "filled" with required empty) ──
import { collect, fillOne, launchBrowser, pageBlockers } from "./auto";
{
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(`<form>
      <label for="fn">First name *</label><input id="fn" required>
      <fieldset><label>Which do you use? *</label>
        <div><input type="checkbox" id="c1" name="q_a"><label for="c1">TypeScript</label></div>
        <div><input type="checkbox" id="c2" name="q_b"><label for="c2">Go</label></div></fieldset>
      <div aria-hidden="true" style="display:none"><label for="hs">Source *</label><select id="hs" required><option value="">Select</option><option>LinkedIn</option><option>Other</option></select></div>
      <label for="loc">Current location *</label><input id="loc" name="location" required>
      <div id="dd" class="dropdown-results"></div>
      <label><input type="checkbox" id="adult" required> I am over 18 *</label>
      <label for="why">Why us? *</label><textarea id="why"></textarea>
    </form>
    <script>
      document.getElementById("loc").addEventListener("input", (e) => {
        document.getElementById("dd").innerHTML = e.target.value ? '<div class="dropdown-location">Lahore, Punjab, Pakistan</div><div class="dropdown-location">Lahore Cantt</div>' : "";
        for (const d of document.querySelectorAll(".dropdown-location")) d.onclick = () => { window.picked = d.textContent; document.getElementById("dd").innerHTML = ""; };
      });
    </script>`);
    const fields = await collect(page);
    const group = fields.find((x) => x.kind === "checkboxes");
    assert.ok(group, "distinct-name checkboxes in one fieldset are one question");
    assert.deepEqual(group!.options, ["TypeScript", "Go"]);
    assert.ok(group!.required, "asterisk in the question marks it required");
    const hidden = fields.find((x) => x.kind === "select");
    assert.ok(hidden?.required, "hidden required native select collected");
    const plan = planFromProfile(fields, { ...bundle, profile: { ...bundle.profile, location: "Lahore, Pakistan" } });
    for (const p of plan) if (p.field.kind === "select") p.value = "LinkedIn";
    for (const p of plan) if (p.field.kind === "checkboxes") p.value = "TypeScript";
    for (const p of plan) await fillOne(page, p, null, "");
    assert.equal(await page.locator("#hs").inputValue(), "LinkedIn", "hidden select set with force");
    assert.ok(await page.locator("#c1").isChecked());
    assert.equal(await page.evaluate("window.picked"), "Lahore, Punjab, Pakistan", "typeahead suggestion picked");
    const left = await pageBlockers(page, plan);
    assert.ok(left.some((l) => /over 18/i.test(l)), `unchecked required checkbox blocks: ${left}`);
    assert.ok(left.some((l) => /why us/i.test(l)), `empty starred question blocks: ${left}`);
    assert.ok(!left.some((l) => /first name/i.test(l)), "filled ones don't");
    console.log("browser collect/verify ok");
  } finally {
    await browser.close();
  }
}
