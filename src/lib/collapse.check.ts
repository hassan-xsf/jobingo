import assert from "node:assert/strict";
import { collapseDupes, moreNote, normCompany } from "./collapse";

assert.equal(normCompany("Systems (Pvt.) Ltd."), "systems");
assert.equal(normCompany("Systems Limited"), "systems");
assert.equal(normCompany("10Pearls"), "10pearls");

const rows = [
  { id: 1, title: "React Developer", company: "Systems Ltd", location: "Lahore" },
  { id: 2, title: "React  developer", company: "Systems (Pvt) Limited", location: "Karachi" },
  { id: 3, title: "Backend Engineer", company: "Systems Ltd", location: "Lahore" },
  { id: 4, title: "React Developer", company: "Systems Ltd", location: "Islamabad" },
  { id: 5, title: "React Developer", company: "Other Co", location: "Lahore" },
  { id: 6, title: "Backend Engineer", company: "Systems", location: "Lahore" }, // same place, another board
];
const out = collapseDupes(rows);
assert.deepEqual(out.map((r) => r.id), [1, 3, 5], "first copy kept, order kept");
assert.deepEqual(out[0].more, ["Karachi", "Islamabad"]);
assert.equal(moreNote(out[0].more), "+2 locations");
assert.equal(moreNote(out[1].more), "+1 copy");
assert.equal(moreNote(out[2].more), "");
console.log("collapse.check ok");
