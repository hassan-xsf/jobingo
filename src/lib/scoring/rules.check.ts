import assert from "node:assert/strict";
import { ruleScore, type ScoreContext } from "./rules";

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
  { title: "Software Engineer Intern", description: "Requires active security clearance", location: "Remote", remote: true, jobType: "internship", postedAt: new Date() },
  ctx,
);
assert.equal(excluded.score, 0);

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
console.log("rules.check ok", { good: good.score, senior: senior.score, onsite: onsite.score, unrelated: unrelated.score, ft: ft.score });
