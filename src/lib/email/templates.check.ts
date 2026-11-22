import assert from "node:assert/strict";
import { buildVars, renderTemplate, textToHtml, validateDraft } from "./templates";
import { SETTING_DEFAULTS } from "../settings";

const vars = buildVars({ contactName: "Jane Doe", fullName: "Ali Khan", role: "Backend Intern", company: "Acme", headline: "CS student who ships Node APIs", links: { github: "https://github.com/ali" } });
assert.equal(vars.firstName, "Jane");
assert.equal(vars.pitch, "I'm a CS student who ships Node APIs.");
assert.equal(buildVars({ fullName: "A" }).firstName, "there");

const body = renderTemplate(SETTING_DEFAULTS.email.bodyTemplate, vars);
assert.ok(body.startsWith("Hi Jane,"));
assert.ok(body.includes("Backend Intern opening at Acme"));
assert.ok(!body.includes("{{"));
const subject = renderTemplate(SETTING_DEFAULTS.email.subjectTemplate, vars);
assert.equal(subject, "Backend Intern at Acme: Ali Khan");
assert.equal(validateDraft({ subject, body }, { mustInclude: ["Ali Khan"] }), null);

assert.equal(renderTemplate("Hi {{nope}}", vars), "Hi {{nope}}");
assert.match(validateDraft({ subject: "x", body: "Hi {{nope}}" })!, /unfilled/);
assert.match(validateDraft({ subject: "x", body: "Hi [Company Name], thanks" })!, /placeholder/);
assert.match(validateDraft({ subject: "", body: "b" })!, /subject/);
assert.match(validateDraft({ subject: "x", body: "word ".repeat(161) })!, /161 words/);
assert.match(validateDraft({ subject: "x", body: "hello" }, { mustInclude: ["Ali Khan"] })!, /missing/);
assert.ok(textToHtml("a <b>\n\nhttps://x.y/z").includes('<a href="https://x.y/z">'));
assert.ok(textToHtml("<script>").includes("&lt;script&gt;"));
console.log("templates.check ok");
