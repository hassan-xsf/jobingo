import assert from "node:assert/strict";
import { parseAtsUrl } from "./ats-discovery";

const cases: [string, ReturnType<typeof parseAtsUrl>][] = [
  ["https://boards.greenhouse.io/stripe/jobs/8172510", { ats: "greenhouse", slug: "stripe", jobId: "8172510" }],
  ["https://job-boards.greenhouse.io/anthropic/jobs/123?gh_src=x", { ats: "greenhouse", slug: "anthropic", jobId: "123" }],
  ["https://boards.greenhouse.io/embed/job_app?for=figma&token=555", { ats: "greenhouse", slug: "figma", jobId: "555" }],
  ["https://boards.greenhouse.io/stripe", { ats: "greenhouse", slug: "stripe", jobId: null }],
  ["https://jobs.lever.co/viget/97ce124c-70d8-4678-abcd-fee80309f191/apply", { ats: "lever", slug: "viget", jobId: "97ce124c-70d8-4678-abcd-fee80309f191" }],
  ["https://jobs.ashbyhq.com/ramp/34413f8d-26bf-4bbc-8ade-eb309a0e2245", { ats: "ashby", slug: "ramp", jobId: "34413f8d-26bf-4bbc-8ade-eb309a0e2245" }],
  ["https://apply.workable.com/huggingface/j/81B46579FE/", { ats: "workable", slug: "huggingface", jobId: "81B46579FE" }],
  ["https://jobs.smartrecruiters.com/BoschGroup/744000162816215-product-manager", { ats: "smartrecruiters", slug: "BoschGroup", jobId: "744000162816215" }],
  ["https://zameen.breezy.hr/p/471c1732b7bb01-admin-associate", { ats: "breezy", slug: "zameen", jobId: "471c1732b7bb01" }],
  ["https://zameen.breezy.hr/", { ats: "breezy", slug: "zameen", jobId: null }],
  ["https://wizdaa.recruitee.com/o/senior-full-stack-engineer-pk-backend-focused/c/new", { ats: "recruitee", slug: "wizdaa", jobId: "senior-full-stack-engineer-pk-backend-focused" }],
  ["https://www.recruitee.com/", null],
  ["https://gsk.wd5.myworkdayjobs.com/en-US/GSKCareers/job/Karachi/Medical-Rep_R-123", { ats: "workday", slug: "gsk.wd5/GSKCareers", jobId: "job/Karachi/Medical-Rep_R-123" }],
  ["https://unilever.wd3.myworkdayjobs.com/Unilever_Experienced_Professionals", { ats: "workday", slug: "unilever.wd3/Unilever_Experienced_Professionals", jobId: null }],
  ["https://gosaas.bamboohr.com/careers/82", { ats: "bamboohr", slug: "gosaas", jobId: "82" }],
  ["https://softwarefinder.na.teamtailor.com/jobs/718306-associate-director", { ats: "teamtailor", slug: "softwarefinder.na", jobId: "718306" }],
  ["https://tkxel.zohorecruit.com/jobs/Careers/524295000044752016/Senior-Computer-Vision-Engineer", { ats: "zoho", slug: "tkxel", jobId: "524295000044752016" }],
  ["https://www.bamboohr.com/careers/", null],
  ["https://apply.workable.com/j/81B46579FE", null],
  ["https://www.linkedin.com/jobs/view/123", null],
  ["not a url", null],
];
for (const [url, want] of cases) assert.deepEqual(parseAtsUrl(url), want, url);

// Bulk board discovery: one query per ATS host and place, Pakistan first.
const { boardQueries } = await import("@/lib/pipeline/ats-discover");
const qs = boardQueries();
assert.equal(new Set(qs).size, qs.length);
assert.ok(qs.includes("site:myworkdayjobs.com Lahore") && qs.includes("site:jobs.lever.co remote"));
console.log("ats-discovery.check ok");
