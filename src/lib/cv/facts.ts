/** Autofill facts the profile page asks for by name (profiles.facts keys). Anything else is a custom row. */
export const FACT_FIELDS = [
  // Per country: "authorized to work in the US?" is answered Yes only if the US is listed (src/lib/apply/match.ts authAnswer).
  { key: "workAuthCountries", label: "Countries you can work in without sponsorship", placeholder: "e.g. Pakistan, United Kingdom" },
  { key: "needsSponsorship", label: "Needs visa sponsorship (when a question names no country)", options: ["", "No", "Yes"] },
  { key: "salaryExpectation", label: "Salary expectation", placeholder: "e.g. $90k-110k / 25 USD/h" },
  { key: "noticePeriod", label: "Notice period", placeholder: "e.g. 2 weeks" },
  { key: "earliestStartDate", label: "Earliest start date", placeholder: "e.g. 2027-01-15" },
  { key: "willingToRelocate", label: "Willing to relocate", options: ["", "Yes", "No"] },
  { key: "yearsExperience", label: "Years of experience", placeholder: "e.g. 3" },
  { key: "highestEducation", label: "Highest education", placeholder: "e.g. BSc Computer Science" },
  { key: "university", label: "University" },
  { key: "graduationDate", label: "Graduation date", placeholder: "e.g. 2026-06" },
  { key: "gender", label: "Gender (EEO)", eeo: true },
  { key: "ethnicity", label: "Race / ethnicity (EEO)", eeo: true },
  { key: "veteranStatus", label: "Veteran status (EEO)", eeo: true },
  { key: "disabilityStatus", label: "Disability status (EEO)", eeo: true },
  { key: "pronouns", label: "Pronouns", placeholder: "optional" },
] as const satisfies readonly { key: string; label: string; placeholder?: string; options?: readonly string[]; eeo?: boolean }[];

export const FACT_KEYS: string[] = FACT_FIELDS.map((f) => f.key);
export const EEO_DEFAULT = "Decline to answer";
