import assert from "node:assert/strict";
import { detectJobType, detectRemote, domainOf, fetchText, guessAts, keywordStems, matchesQuery, normalKeywords, pLimit, setBlockedRetry, slugToName, stripHtml } from "./util";

const q = { keywords: "", location: "", remoteOnly: false, jobType: "any", maxAgeDays: 0 };

// stripHtml
assert.equal(stripHtml("<p>Hello&nbsp;<b>world</b></p><p>Second &amp; last</p>"), "Hello world\nSecond & last");
assert.match(stripHtml("&lt;p&gt;Escaped &amp;amp; ok&lt;/p&gt;&lt;ul&gt;&lt;li&gt;one&lt;/li&gt;&lt;/ul&gt;"), /^Escaped & ok\n• one$/);
assert.equal(stripHtml(""), "");

// detectJobType / detectRemote
assert.equal(detectJobType("Software Engineering Intern, Summer 2027"), "internship");
assert.equal(detectJobType("Internal Tools Engineer"), "unknown");
assert.equal(detectJobType("New Grad Software Engineer"), "fulltime");
assert.equal(detectJobType("Contract Designer"), "contract");
assert.equal(detectRemote("Remote - US"), true);
assert.equal(detectRemote("San Francisco, CA"), false);

// guessAts / domainOf
assert.equal(guessAts("https://boards.greenhouse.io/stripe/jobs/1"), "greenhouse");
assert.equal(guessAts("https://job-boards.greenhouse.io/stripe/jobs/1"), "greenhouse");
assert.equal(guessAts("https://jobs.lever.co/viget/abc"), "lever");
assert.equal(guessAts("https://jobs.ashbyhq.com/ramp/abc"), "ashby");
assert.equal(guessAts("https://acme.wd5.myworkdayjobs.com/x"), "workday");
assert.equal(guessAts("https://example.com"), null);
assert.equal(domainOf("https://www.Stripe.com/jobs"), "stripe.com");
assert.equal(domainOf("stripe.com"), "stripe.com");
assert.equal(domainOf("not a url"), null);
assert.equal(slugToName("open-ai_labs"), "Open Ai Labs");

// matchesQuery
const job = { title: "Software Engineer Intern", description: "Work with React and TypeScript on our frontend platform.", location: "New York, NY", jobType: "unknown" };
assert.equal(matchesQuery(job, { ...q, keywords: "software engineer intern" }), true);
assert.equal(matchesQuery({ title: "Accountant", location: "Lahore" }, { ...q, keywords: "", location: "Pakistan" }), true, "city satisfies its country");
assert.equal(matchesQuery({ title: "Accountant", location: "Dubai" }, { ...q, keywords: "", location: "Pakistan" }), false);
assert.equal(matchesQuery(job, { ...q, keywords: "software engineer" }), true);
assert.equal(matchesQuery(job, { ...q, keywords: "data scientist, software engineer" }), true, "OR groups");
assert.equal(matchesQuery(job, { ...q, keywords: "data scientist" }), false);
assert.equal(matchesQuery(job, { ...q, keywords: "react" }), false, "single word must be in title");
assert.equal(matchesQuery(job, { ...q, keywords: "frontend platform" }), false, "phrase in desc needs a title word");
assert.equal(matchesQuery({ ...job, title: "Frontend Engineer" }, { ...q, keywords: "frontend platform" }), true);
assert.equal(matchesQuery(job, { ...q, keywords: "intern" }), true);
assert.equal(matchesQuery({ ...job, title: "Internal Tools Engineer" }, { ...q, keywords: "intern" }), false, "intern != internal");
assert.equal(matchesQuery({ ...job, title: "Software Engineers" }, { ...q, keywords: "software engineer" }), true, "plural");
assert.equal(matchesQuery(job, { ...q, location: "New York" }), true);
assert.equal(matchesQuery(job, { ...q, location: "London" }), false);
assert.equal(matchesQuery({ ...job, location: "Remote" }, { ...q, location: "London" }), true, "remote passes location");
assert.equal(matchesQuery(job, { ...q, remoteOnly: true }), false);
assert.equal(matchesQuery(job, { ...q, location: "remote" }), false);
assert.equal(matchesQuery(job, { ...q, jobType: "internship" }), true);
assert.equal(matchesQuery(job, { ...q, jobType: "contract" }), false);
assert.equal(matchesQuery({ ...job, title: "Software Engineer" }, { ...q, jobType: "fulltime" }), true, "unknown counts as fulltime");
const now = Date.parse("2026-11-21T00:00:00Z");
assert.equal(matchesQuery({ ...job, postedAt: new Date(now - 20 * 86_400_000) }, { ...q, maxAgeDays: 14 }, now), false);
assert.equal(matchesQuery({ ...job, postedAt: new Date(now - 2 * 86_400_000) }, { ...q, maxAgeDays: 14 }, now), true);
assert.equal(matchesQuery({ ...job, postedAt: null }, { ...q, maxAgeDays: 14 }, now), true);

// pLimit
const limit = pLimit(2);
let active = 0;
let peak = 0;
await Promise.all(
  Array.from({ length: 6 }, () =>
    limit(async () => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
    }),
  ),
);
assert.equal(peak, 2);

// Light stemming: engineer ↔ engineering, intern ↔ internship, never intern ↔ internal.
assert.ok(matchesQuery({ title: "Software Engineering Intern" }, { ...q, keywords: "software engineer intern" }));
assert.ok(matchesQuery({ title: "Summer Internship 2027" }, { ...q, keywords: "intern" }));
assert.ok(!matchesQuery({ title: "Internal Tools Engineer" }, { ...q, keywords: "intern" }));

// Cache keys: order, case and spacing don't matter.
assert.equal(normalKeywords("Node ,  React Dev,node"), normalKeywords("react dev, node"));
assert.equal(normalKeywords("react dev, node"), "node,react dev");
// Index pre-filter: every title matchesQuery accepts contains one of the stems.
assert.deepEqual(keywordStems("Software Engineering Intern, internships"), ["software", "engineer", "intern"]);
for (const [title, kw] of [["Software Engineering Intern", "software engineer intern"], ["Summer Internship 2027", "internships"], ["Senior React Developers", "react developer"]] as const) {
  assert.ok(matchesQuery({ title }, { ...q, keywords: kw }), title);
  assert.ok(keywordStems(kw).some((w) => title.toLowerCase().includes(w)), `${title} passes the pre-filter`);
}

// Blocked fetch (403 / network error) gets one retry through the server's proxy; other statuses don't.
{
  const real = globalThis.fetch;
  let direct: Response | Error = new Response("no", { status: 403 });
  globalThis.fetch = (async () => {
    if (direct instanceof Error) throw direct;
    return direct;
  }) as typeof fetch;
  setBlockedRetry(async () => new Response("via proxy"));
  assert.equal(await fetchText("https://x.test/"), "via proxy");
  direct = new Error("fetch failed");
  assert.equal(await fetchText("https://x.test/"), "via proxy");
  direct = new Response("gone", { status: 404 });
  await assert.rejects(fetchText("https://x.test/"), /HTTP 404/);
  setBlockedRetry(null);
  direct = new Response("no", { status: 403 });
  await assert.rejects(fetchText("https://x.test/"), /HTTP 403/);
  globalThis.fetch = real;
}

console.log("util.check ok");
