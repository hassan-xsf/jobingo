// Self-check: npx tsx src/lib/apply/match.check.ts
import assert from "node:assert/strict";
import { FACT_FIELDS } from "@/lib/cv/facts";
import { classifyField, countriesIn, pickOption, strongMatch, valueFor, type Bundle, type FieldKey } from "./match";

const labels: [string, FieldKey | null][] = [
  ["First Name*", "firstName"],
  ["Last name", "lastName"],
  ["Legal first name", "firstName"],
  ["Surname / Family name", "lastName"],
  ["Full name", "fullName"],
  ["Name", "fullName"],
  ["Email Address", "email"],
  ["Phone Number", "phone"],
  ["Mobile phone", "phone"],
  ["Resume/CV", "resume"],
  ["Cover Letter", "coverLetter"],
  ["LinkedIn Profile", "linkedin"],
  ["LinkedIn URL", "linkedin"],
  ["GitHub URL", "github"],
  ["Portfolio", "portfolio"],
  ["Website", "website"],
  ["Personal website or blog", "website"],
  ["Current Company", "currentCompany"],
  ["Current employer", "currentCompany"],
  ["Current job title", "currentTitle"],
  ["Location (City)", "city"],
  ["Current location", "location"],
  ["City", "city"],
  ["Country", "country"],
  ["Are you legally authorized to work in the United States?", "workAuthorization"],
  ["Will you now or in the future require sponsorship for employment visa status (e.g. H-1B visa status)?", "needsSponsorship"],
  ["Do you require visa sponsorship?", "needsSponsorship"],
  ["What are your salary expectations?", "salary"],
  ["Desired compensation", "salary"],
  ["What is your notice period?", "noticePeriod"],
  ["Earliest start date", "startDate"],
  ["When can you start?", "startDate"],
  ["Are you willing to relocate?", "relocate"],
  ["How many years of professional experience do you have?", "yearsExperience"],
  ["Highest level of education", "education"],
  ["School", "university"],
  ["University name", "university"],
  ["Expected graduation date", "graduationDate"],
  ["Gender", "gender"],
  ["I consider myself a member of the LGBTQ+ community. (optional)", "gender"],
  ["Are you Hispanic/Latino?", "ethnicity"],
  ["Race", "ethnicity"],
  ["Veteran Status", "veteran"],
  ["Disability Status", "disability"],
  ["Pronouns", "pronouns"],
  ["How did you hear about this job?", "howDidYouHear"],
  ["Why do you want to work here?", null],
  ["Describe a challenging project", null],
];
for (const [label, want] of labels) assert.equal(classifyField({ label }), want, label);

// Attribute fallbacks
assert.equal(classifyField({ autocomplete: "given-name", label: "Something" }), "firstName");
assert.equal(classifyField({ type: "email" }), "email");
assert.equal(classifyField({ name: "job_application[last_name]" }), "lastName");
assert.equal(classifyField({ type: "file", name: "resume" }), "resume");
assert.equal(classifyField({ type: "file", label: "Cover letter (optional)" }), "coverLetter");
assert.equal(classifyField({ placeholder: "LinkedIn profile URL" }), "linkedin");

const b: Bundle = {
  profile: { fullName: "Ada Byron Lovelace", email: "ada@x.dev", phone: "+1 555 0100", location: "London, United Kingdom", links: { linkedin: "https://linkedin.com/in/ada", github: "" } },
  facts: { "Work Authorization": "Yes", needsSponsorship: "No", salary: "90000" },
  answers: {},
};
assert.equal(valueFor("firstName", b), "Ada");
assert.equal(valueFor("lastName", b), "Byron Lovelace");
assert.equal(valueFor("city", b), "London");
assert.equal(valueFor("country", b), "United Kingdom");
assert.equal(valueFor("linkedin", b), "https://linkedin.com/in/ada");
assert.equal(valueFor("github", b), null);
assert.equal(valueFor("workAuthorization", b), null, "country-blind 'Yes' is never answered");
assert.equal(valueFor("needsSponsorship", b), "No", "no country in the question: the general fact");
assert.equal(valueFor("gender", b), null);

assert.equal(pickOption("Yes", ["Select...", "Yes", "No"]), "Yes");
assert.equal(pickOption("yes", ["No, I am not", "Yes, I am authorized"]), "Yes, I am authorized");
assert.equal(pickOption("No", ["Yes", "No, I will not require sponsorship"]), "No, I will not require sponsorship");
assert.equal(pickOption("Prefer not to say", ["Male", "Female", "I don't wish to answer"]), "I don't wish to answer");
assert.equal(pickOption("Decline", ["Yes", "No", "Decline to self-identify"]), "Decline to self-identify");
assert.equal(pickOption("United Kingdom", ["United States", "United Kingdom", "Canada"]), "United Kingdom");
assert.equal(pickOption("Bachelor's", ["High school", "Bachelor's Degree", "Master's Degree"]), "Bachelor's Degree");
assert.equal(pickOption("Male", ["Female", "Male", "Non-binary"]), "Male");
assert.equal(pickOption("", ["Yes"]), null);
assert.equal(pickOption("Klingon", ["Yes", "No"]), null);

// ── Work authorization is per country (QA blocker: PK auth answered Yes to US/UK questions) ──
{
  const pk: Bundle = { ...b, profile: { ...b.profile, location: "Lahore, Pakistan" }, facts: { workAuthCountries: "Pakistan", needsSponsorship: "Yes" } };
  const auth = (label: string, bundle = pk, jobLocation = "") => valueFor(classifyField({ label })!, bundle, { label, jobLocation });
  assert.equal(auth("Are you legally authorized to work in the United States?"), "No");
  assert.equal(auth("Are you authorized to work in the U.S.?"), "No");
  assert.equal(auth("Are you legally eligible to work in the UK?"), "No");
  assert.equal(auth("Are you authorized to work in Pakistan?"), "Yes");
  assert.equal(auth("Will you require visa sponsorship to work in the US?"), "Yes");
  assert.equal(auth("Will you require visa sponsorship to work in Pakistan?"), "No");
  assert.equal(auth("Are you legally authorized to work in the country this job is in?"), null, "unknown country: left for the user");
  assert.equal(auth("Are you legally authorized to work in the country this job is in?", pk, "Remote, US"), "No", "job location decides");
  assert.equal(auth("Are you legally authorized to work in the country this job is in?", pk, "Karachi, Pakistan"), "Yes");
  assert.equal(auth("Are you authorized to work in the US or Pakistan?"), null, "mixed: the user decides");
  assert.equal(auth("Will you now or in the future require sponsorship?"), "Yes", "no country anywhere: general sponsorship fact");
  // Old free-text fact still works, read by country; a bare "Yes" never does.
  const old = (t: string) => ({ ...pk, facts: { workAuthorization: t } });
  assert.equal(auth("Are you authorized to work in Pakistan?", old("Yes, authorized to work in Pakistan")), "Yes");
  assert.equal(auth("Are you authorized to work in the US?", old("Yes, authorized to work in Pakistan")), "No");
  assert.equal(auth("Are you authorized to work in the US?", old("US citizen")), "Yes");
  assert.equal(auth("Are you authorized to work in the US?", old("Yes")), null);
  assert.equal(auth("Are you authorized to work in the US?", { ...pk, facts: {} }), null, "nothing known: never default Yes");
  // "us" the pronoun is not the United States
  assert.deepEqual(countriesIn("Why do you want to join us?"), []);
  assert.deepEqual(countriesIn("USA, Canada or the EU"), ["United States", "European Union", "Canada"]);
  // Yes/No picked from US-worded options never comes from raw text
  assert.equal(pickOption("No", ["I am authorized to work in the US", "I require sponsorship to work in the US"]), null);
}

// ── Every profile fact is used by autofill (QA: 6 facts were never read) ──
{
  const keys: FieldKey[] = ["firstName", "lastName", "fullName", "email", "phone", "phoneCountry", "location", "city", "country", "linkedin", "github", "portfolio", "website", "twitter", "currentCompany", "currentTitle", "salary", "workAuthorization", "needsSponsorship", "noticePeriod", "startDate", "relocate", "yearsExperience", "education", "university", "graduationDate", "gender", "ethnicity", "veteran", "disability", "pronouns", "coverLetter", "resume", "howDidYouHear"];
  const empty: Bundle = { profile: { fullName: "", email: "", phone: "", location: "", links: {} }, facts: {}, answers: {} };
  for (const f of FACT_FIELDS) {
    const value = f.key === "workAuthCountries" ? "Pakistan" : f.key === "needsSponsorship" ? "Yes" : `VAL_${f.key}`;
    const bundle = { ...empty, facts: { [f.key]: value } };
    const want = f.key === "workAuthCountries" ? "Yes" : value;
    const label = f.key === "needsSponsorship" ? "Will you require sponsorship?" : "Are you authorized to work in Pakistan?";
    const used = keys.some((k) => valueFor(k, bundle, { label }) === want);
    assert.ok(used, `fact ${f.key} never reaches valueFor`);
  }
  const all: Bundle = { ...empty, facts: { salaryExpectation: "90k", earliestStartDate: "2027-02-01", willingToRelocate: "Yes", highestEducation: "BSc", veteranStatus: "I am not a protected veteran", disabilityStatus: "No" } };
  assert.equal(valueFor("salary", all), "90k");
  assert.equal(valueFor("startDate", all), "2027-02-01");
  assert.equal(valueFor("relocate", all), "Yes");
  assert.equal(valueFor("education", all), "BSc");
  assert.equal(valueFor("veteran", all), "I am not a protected veteran");
  assert.equal(valueFor("disability", all), "No");
}

// ── Label classification (word boundaries, questions, referrals, links) ──
for (const [label, want] of [
  ["Do you embrace remote-first culture?", null],
  ["Please describe your experience with trace tooling", null],
  ["Do you have excellent communication skills?", null],
  ["Cancellation policy acknowledgement", null],
  ["Have you previously worked for this employer?", null],
  ["Are you willing to work at our location in Berlin?", null],
  ["Cell phone", "phone"],
  ["If you were referred by an employee, enter their name", null],
  ["Referred by (employee name)", null],
  ["Name pronunciation", null],
  ["Twitter URL", "twitter"],
  ["X / Twitter", "twitter"],
  ["Preferred full name", "fullName"],
  ["Preferred first name", "firstName"],
  ["Phone country code", "phoneCountry"],
  ["How did you hear about us? (Referral)", "howDidYouHear"],
] as [string, FieldKey | null][])
  assert.equal(classifyField({ label }), want, label);
assert.equal(valueFor("firstName", { ...b, profile: { ...b.profile, fullName: "Jane Q. Doe-Test" } }), "Jane");
assert.equal(valueFor("lastName", { ...b, profile: { ...b.profile, fullName: "Jane Q. Doe-Test" } }), "Doe-Test", "middle initial dropped");
assert.equal(valueFor("twitter", { ...b, profile: { ...b.profile, links: { twitter: "https://x.com/ada" } } }), "https://x.com/ada");
assert.equal(valueFor("phoneCountry", { ...b, profile: { ...b.profile, location: "Lahore, Pakistan" } }), "Pakistan");
assert.equal(pickOption("Pakistan", ["United States (+1)", "United Kingdom (+44)", "Pakistan (+92)"], "phoneCountry"), "Pakistan (+92)");

// ── Option matching ──
assert.equal(pickOption("N/A", ["Yes", "No"]), null, "N/A is not No");
assert.equal(pickOption("N/A", ["Yes", "No", "Not applicable"]), "Not applicable");
assert.equal(pickOption("Pakistan", ["USA", "United Kingdom", "Canada", "Other"], "country"), "Other", "unlisted country: Other");
assert.equal(pickOption("Pakistan", ["USA", "United Kingdom", "Canada"], "country"), null);
assert.equal(pickOption("United States", ["United Kingdom", "Canada"], "country"), null, "no shared-word fallback for countries");
assert.equal(pickOption("United States", ["USA", "United Kingdom", "Canada"], "country"), "USA", "alias before words");
assert.equal(pickOption("Lahore", ["Lahore Cantt", "Islamabad"], "city"), "Lahore Cantt");
assert.equal(pickOption("New Lahore Town", ["Old Karachi Town"], "city"), null, "no shared-word fallback for cities");
assert.equal(pickOption("5", ["0-1 years", "1-3 years", "3-5 years", "5-10 years", "10+ years"]), "5-10 years");
assert.equal(pickOption("4", ["0-1 years", "1-3 years", "3-5 years", "5-10 years", "10+ years"]), "3-5 years");
assert.equal(pickOption("12", ["0-1 years", "1-3 years", "3-5 years", "5-10 years", "10+ years"]), "10+ years");
assert.equal(pickOption("0", ["Less than 1 year", "1-2 years"]), "Less than 1 year");
assert.equal(pickOption("Female", ["Male", "Non-binary"]), null, "male is not inside female");
assert.equal(pickOption("BSc Computer Science", ["High School", "Bachelor's Degree", "Master's Degree"]), "Bachelor's Degree");
assert.equal(pickOption("No", ["Yes", "No, I don't want to relocate"]), "No, I don't want to relocate");
assert.equal(pickOption("Lahore, Pakistan", ["United States of America", "Pakistan", "Other"], "location"), "Pakistan", "location list of countries");
assert.equal(classifyField({ label: "Preferred First & Last Name" }), "fullName");
assert.ok(strongMatch("4", "3-5 years"));
assert.ok(!strongMatch("No", "Not applicable"));
assert.ok(!strongMatch("Lahore, Pakistan", "Lahore University of Management Sciences"));

console.log("match.check: ok");
