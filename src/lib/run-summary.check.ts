import assert from "node:assert/strict";
import { friendlyRunResult } from "./run-summary";

const names: Record<string, string> = { rozee: "Rozee.pk", mustakbil: "Mustakbil" };
const name = (id: string) => names[id] ?? id;

assert.equal(friendlyRunResult("12 matching jobs, 3 new (linkedin 3)", name), "12 matching jobs, 3 new (linkedin 3)");
assert.equal(
  friendlyRunResult("5 matching jobs, 1 new; rozee failed: HTTP 403 for https://www.rozee.pk/job/jsearch/q/react; mustakbil failed: The operation was aborted due to timeout", name),
  "5 matching jobs, 1 new. Couldn't search Rozee.pk (blocked the server; the extension can search it), Mustakbil (took too long)",
);
// A message with "; " inside stays one failure.
assert.equal(
  friendlyRunResult("0 matching jobs, 0 new; server failed: this server runs none of this search's sources; the Jobingo extension does", name),
  "0 matching jobs, 0 new. Only the Jobingo extension searches these boards",
);
assert.equal(friendlyRunResult("3 matching jobs, 0 new | server: 1 matching jobs, 0 new; foo failed: getaddrinfo ENOTFOUND foo.pk", name), "3 matching jobs, 0 new | server: 1 matching jobs, 0 new. Couldn't search foo (couldn't be reached)");
assert.equal(friendlyRunResult("1 matching jobs, 0 new; rozee failed: HTTP 502 for https://x", name), "1 matching jobs, 0 new. Couldn't search Rozee.pk (board was down)");
console.log("run-summary.check ok");
