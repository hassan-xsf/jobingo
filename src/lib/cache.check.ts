import assert from "node:assert/strict";
import { cached } from "./cache";
import { eachLimit } from "./pipeline/run-job";

// Concurrent callers share one fetch.
let calls = 0;
const slow = () => new Promise<number>((r) => setTimeout(() => r(++calls), 20));
const [a, b] = await Promise.all([cached("k", slow), cached("k", slow)]);
assert.equal(calls, 1, "one fetch for two callers");
assert.equal(a, b);

// Failures are not kept.
await assert.rejects(cached("bad", () => Promise.reject(new Error("x"))));
await new Promise((r) => setTimeout(r, 0));
assert.equal(await cached("bad", async () => 7), 7, "retry after failure");

// Expiry.
assert.equal(await cached("ttl", async () => 1, 1), 1);
await new Promise((r) => setTimeout(r, 5));
assert.equal(await cached("ttl", async () => 2, 1), 2, "refetch after ttl");

// eachLimit never runs more than n at once and runs every item.
let active = 0;
let peak = 0;
const seen: number[] = [];
await eachLimit(
  Array.from({ length: 10 }, (_, i) => i),
  async (i) => {
    peak = Math.max(peak, ++active);
    await new Promise((r) => setTimeout(r, 5));
    seen.push(i);
    active--;
  },
  3,
);
assert.equal(peak, 3);
assert.equal(seen.length, 10);

console.log("cache.check ok");
process.exit(0);
