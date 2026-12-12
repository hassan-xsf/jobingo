import assert from "node:assert/strict";
import { experienceFromYears, misfit, ruleScore, yearsRequired, type ScoreContext } from "./rules";

const day = 86_400_000;
const ctx: ScoreContext = {
  profileSkills: ["react", "typescript", "node.js", "postgresql", "python", "aws"],
  cvKeywords: ["next.js", "graphql"],
  search: { keywords: "software engineer intern, frontend intern", location: "", remoteOnly: true, jobType: "internship", excludeKeywords: "clearance" },
};

const good = ruleScore(
  { title: "Software Engineer Intern", description: "We use React, TypeScript, Node.js and PostgreSQL on AWS.", location: "Remote", remote: true, jobType: "internship", postedAt: new Date(Date.now() - day) },
  ctx,
);
assert.ok(good.score >= 85, `good ${good.score}`);
assert.ok(good.reasons.includes("title matches"));

const senior = ruleScore(
  { title: "Senior Software Engineer", description: "React TypeScript Node.js", location: "Remote", remote: true, jobType: "fulltime", postedAt: new Date() },
  ctx,
);
assert.ok(senior.score < 40, `senior ${senior.score}`);
assert.ok(senior.reasons.includes("too senior"));

const excluded = ruleScore(
  { title: "Software Engineer Intern (clearance required)", description: "", location: "Remote", remote: true, jobType: "internship", postedAt: new Date() },
  ctx,
);
assert.equal(excluded.score, 0);
// Exclude words match the title only: a junior role whose description mentions "senior engineers" stays.
const juniorCtx: ScoreContext = { ...ctx, search: { keywords: "junior software engineer", location: "", remoteOnly: false, jobType: "any", excludeKeywords: "senior, lead" } };
const mentored = ruleScore(
  { title: "Junior Software Engineer", description: "You'll be mentored by senior engineers and our tech lead. React, TypeScript.", location: "Lahore", remote: false, jobType: "fulltime", postedAt: new Date() },
  juniorCtx,
);
assert.ok(mentored.score > 0, `mentored ${mentored.score}`);
assert.equal(ruleScore({ title: "Senior Software Engineer", description: "", location: "", remote: false, jobType: "fulltime", postedAt: null }, juniorCtx).score, 0);

const onsite = ruleScore(
  { title: "Software Engineer Intern", description: "React", location: "New York, NY", remote: false, jobType: "internship", postedAt: new Date() },
  ctx,
);
assert.ok(onsite.score < good.score && onsite.reasons.includes("not remote"));

const unrelated = ruleScore(
  { title: "Marketing Coordinator", description: "Social media", location: "Remote", remote: true, jobType: "fulltime", postedAt: new Date(Date.now() - 40 * day) },
  ctx,
);
assert.ok(unrelated.score < 20, `unrelated ${unrelated.score}`);

// Fulltime search: location match matters, C++ term matched exactly.
const ft = ruleScore(
  { title: "Backend Engineer", description: "C++ and Go", location: "Berlin, Germany", remote: false, jobType: "fulltime", postedAt: null },
  { profileSkills: ["c++", "go"], cvKeywords: [], search: { keywords: "backend engineer", location: "Berlin", remoteOnly: false, jobType: "fulltime", excludeKeywords: "" } },
);
assert.ok(ft.score >= 85, `ft ${ft.score}`);
// "c" must not match "c++" text loosely; "java" must not match "javascript".
const js = ruleScore(
  { title: "Engineer", description: "JavaScript only", location: "", remote: false, jobType: "unknown", postedAt: null },
  { profileSkills: ["java"], cvKeywords: [], search: { keywords: "engineer", location: "", remoteOnly: false, jobType: "any", excludeKeywords: "" } },
);
assert.ok(!js.reasons.some((r) => r.startsWith("skills")), "java must not match javascript");

// Hard fit: experience level and "city or remote".
assert.equal(yearsRequired("We need 5+ years of professional experience and 2 years experience with React"), 2);
assert.equal(yearsRequired("3-5 yrs of backend development experience"), 3);
assert.equal(yearsRequired("Fresh graduates welcome"), null);
const job = (title: string, description = "", location = "Karachi, Pakistan", remote = false) => ({ title, description, location, remote });
const fresher = { location: "Karachi", includeRemote: true, experience: "none" };
assert.equal(misfit(job("Senior Software Engineer"), fresher), "needs experience");
assert.equal(misfit(job("Software Engineer", "Minimum 3 years of experience"), fresher), "needs experience");
assert.equal(misfit(job("Junior Software Engineer"), fresher), null);
assert.equal(misfit(job("Lead Trainee Program"), fresher), null); // entry word wins over "lead"
assert.equal(misfit(job("Software Engineer", "", "Lahore, Pakistan"), fresher), "other city");
assert.equal(misfit(job("Software Engineer", "", "Remote", true), fresher), null);
assert.equal(misfit(job("Software Engineer", "", "Remote", true), { ...fresher, includeRemote: false }), "other city");
assert.equal(misfit(job("Software Engineer", "", "Lahore"), { ...fresher, location: "Pakistan" }), null); // a country isn't narrowed
assert.equal(misfit(job("Software Engineer", "", ""), fresher), null);
assert.equal(misfit(job("Software Intern"), { ...fresher, experience: "senior" }), "too junior");
assert.equal(misfit(job("Head of Engineering"), { ...fresher, experience: "mid" }), "wrong level");
// The user's own years count even when the search's experience is "any".
const anyCtx: ScoreContext = { profileSkills: ["react"], cvKeywords: [], search: { keywords: "software engineer", location: "", remoteOnly: false, jobType: "any", excludeKeywords: "", experience: "any" } };
const plain = { title: "Software Engineer", description: "React", location: "", remote: false, jobType: "fulltime", postedAt: null };
const base = ruleScore(plain, anyCtx).score;
const fiveYears = ruleScore({ ...plain, description: "React. Minimum 5 years of professional experience." }, { ...anyCtx, userYears: 1 });
assert.ok(fiveYears.score <= base - 25 && fiveYears.reasons.includes("asks for 5+ years"), `5y ${fiveYears.score}`);
assert.equal(ruleScore({ ...plain, description: "React. 2 years of experience." }, { ...anyCtx, userYears: 1 }).score, base, "within a year is fine");
assert.equal(ruleScore({ ...plain, description: "React. Minimum 5 years of experience." }, anyCtx).score, base, "unknown years: no penalty");
const staff = ruleScore({ ...plain, title: "Staff Software Engineer" }, { ...anyCtx, userYears: 1 });
assert.ok(staff.reasons.includes("too senior"), "staff title for a junior user");
assert.ok(!ruleScore({ ...plain, title: "Staff Software Engineer" }, { ...anyCtx, userYears: 8 }).reasons.includes("too senior"));
assert.ok(ruleScore({ ...plain, title: "Lead Engineer" }, { ...anyCtx, search: { ...anyCtx.search, experience: "junior" } }).reasons.includes("too senior"));
assert.equal(experienceFromYears("0"), "none");
assert.equal(experienceFromYears("2 years"), "junior");
assert.equal(experienceFromYears(""), "any");
console.log("rules.check ok", { good: good.score, senior: senior.score, onsite: onsite.score, unrelated: unrelated.score, ft: ft.score });
