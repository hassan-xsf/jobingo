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
  ["https://apply.workable.com/j/81B46579FE", null],
  ["https://www.linkedin.com/jobs/view/123", null],
  ["not a url", null],
];
for (const [url, want] of cases) assert.deepEqual(parseAtsUrl(url), want, url);
console.log("ats-discovery.check ok");
