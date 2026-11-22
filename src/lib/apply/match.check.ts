// Self-check: npx tsx src/lib/apply/match.check.ts
import assert from "node:assert/strict";
import { classifyField, pickOption, valueFor, type Bundle, type FieldKey } from "./match";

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
assert.equal(valueFor("workAuthorization", b), "Yes");
assert.equal(valueFor("needsSponsorship", b), "No");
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

console.log("match.check: ok");
