// npx tsx src/lib/cv/cv.check.ts  (uses the local DB for the pickCv round trip)
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { extractCvText, readZipEntry } from "./extract";
import { extractKeywords } from "./keywords";
import { scoreCvForJob } from "./pick";
import { cvLocation, cvYears, parseCvRules } from "./parse";

// ── keywords ────────────────────────────────────────────────────────────────
const kw = extractKeywords("Built APIs in Node.js and TypeScript on AWS with PostgreSQL, Docker, C++ and C#. Javascript too. Used GraphQL. GraphQL!");
for (const k of ["node.js", "typescript", "aws", "postgresql", "docker", "c++", "c#", "javascript", "graphql"]) assert.ok(kw.includes(k), `missing ${k}: ${kw}`);
assert.ok(!kw.includes("java"), "java must not match inside javascript");
assert.ok(!extractKeywords("I want to go to the market").includes("go"), "prose 'go' is not Go");
assert.ok(extractKeywords("Languages: Python, Go, Rust").includes("go"));
assert.ok(!extractKeywords("Built a great product").includes("r"));
assert.ok(extractKeywords("Skills: Python, R, SQL").includes("r"));

// ── scoring ─────────────────────────────────────────────────────────────────
const backend = { label: "Backend CV", targetRoles: "backend engineer, node, api", keywords: ["node.js", "postgresql", "aws", "docker", "typescript"] };
const design = { label: "Design CV", targetRoles: "product designer, ux", keywords: ["figma", "ux research", "prototyping"] };
const job = { title: "Senior Backend Engineer", description: "Node.js, TypeScript and PostgreSQL on AWS." };
const sb = scoreCvForJob(backend, job);
const sd = scoreCvForJob(design, job);
assert.ok(sb > 70 && sd < 20, `backend ${sb} design ${sd}`);
assert.ok(scoreCvForJob(design, { title: "Product Designer", description: "Figma, prototyping" }) > 70);
assert.equal(scoreCvForJob(backend, { title: "", description: "" }), 0);

// ── rules parse ─────────────────────────────────────────────────────────────
const p = parseCvRules("Jane Smith\njane.smith@mail.com | +1 415 555 0100\nlinkedin.com/in/janesmith github.com/janes/repo\nPython, SQL");
assert.equal(p.fullName, "Jane Smith");
assert.equal(p.email, "jane.smith@mail.com");
assert.equal(p.phone, "+1 415 555 0100");
assert.equal(p.links.linkedin, "https://linkedin.com/in/janesmith");
assert.equal(p.links.github, "https://github.com/janes");
assert.equal(parseCvRules("# **Jane Smith**\nx").fullName, "Jane Smith", "markdown heading name");
assert.equal(parseCvRules("x · github.com/jane-\ndoe\nSummary").links.github, "https://github.com/jane-doe", "PDF hyphen line-wrap rejoined");

// ── years of experience and location ────────────────────────────────────────
const now = new Date("2026-12-01");
assert.equal(cvYears("Summary\nBackend developer with 4+ years of professional experience.", now), 4);
const cv = [
  "Ali Khan",
  "Lahore, Pakistan | ali@mail.com",
  "Experience",
  "Software Engineer, Acme · Jan 2024 - Present",
  "Intern, Foo Labs · Jun 2023 – Dec 2023",
  "Freelance · 2024 - 2025", // inside the first, counted once
  "Education",
  "BSc Computer Science, FAST",
  "2019 - 2023",
].join("\n");
assert.equal(cvYears(cv, now), 3.5, "Jun 2023 to Dec 2026, overlaps merged, education skipped");
assert.equal(cvYears("Projects\nTodo app 2022 - 2023\nB.Sc. Software Engineering 2018 - 2022", now), 1, "degree line skipped");
assert.equal(cvYears("Fresh graduate, eager to learn", now), null);
assert.equal(cvYears("Worked 03/2020 - 06/2022", now), 2.5);
assert.equal(cvLocation(cv), "Lahore, Pakistan");
assert.equal(cvLocation("Sara\nKarachi · sara@mail.com"), "Karachi, Pakistan");
assert.equal(cvLocation("Max\nBerlin, Germany"), "Berlin, Germany");
assert.equal(cvLocation("Jane\njane@mail.com"), "");

// ── docx (hand-built zip) ───────────────────────────────────────────────────
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(content));
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
const docx = zip({
  "[Content_Types].xml": "<Types/>",
  "word/document.xml": '<w:document><w:body><w:p><w:r><w:t>Jane Smith</w:t></w:r></w:p><w:p><w:r><w:t>Kubernetes &amp; Terraform</w:t></w:r></w:p></w:body></w:document>',
});
assert.equal(readZipEntry(docx, "missing.xml"), null);
const docxText = await extractCvText(docx, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "cv.docx");
assert.equal(docxText, "Jane Smith\nKubernetes & Terraform");

// ── txt + rejections ────────────────────────────────────────────────────────
assert.equal(await extractCvText(Buffer.from("Hello   CV\r\n\r\n\r\n\r\nend"), "text/plain", "cv.txt"), "Hello CV\n\nend");
await assert.rejects(extractCvText(Buffer.from("MZ\x90\x00binarystuff"), "application/x-msdownload", "cv.exe"), /Unsupported/);
await assert.rejects(extractCvText(Buffer.alloc(5 * 1024 * 1024 + 1, 1), "application/pdf", "big.pdf"), /5 MB/);

// ── pdf (generated with Chromium) ───────────────────────────────────────────
const { chromium } = await import("playwright");
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent("<h1>Jane Smith</h1><p>Senior engineer. React, Python and Kubernetes.</p>");
const pdf = await page.pdf();
await browser.close();
const pdfText = await extractCvText(pdf, "application/pdf", "cv.pdf");
assert.match(pdfText, /Jane Smith/);
assert.ok(extractKeywords(pdfText).includes("kubernetes"), pdfText);

// ── pickCv DB round trip ────────────────────────────────────────────────────
const { db, schema, sqlClient } = await import("@/db");
const { eq } = await import("drizzle-orm");
const { pickCv } = await import("./pick");
const [u] = await db.insert(schema.users).values({ username: `test_a2_${Date.now()}`, passwordHash: "x:y" }).returning();
try {
  assert.equal(await pickCv(u.id, job), null);
  const mk = (c: typeof backend, isDefault = false) =>
    db.insert(schema.cvs).values({ userId: u.id, label: c.label, targetRoles: c.targetRoles, keywords: c.keywords, filename: "x.pdf", mime: "application/pdf", content: Buffer.from("x"), isDefault }).returning();
  const [b] = await mk(backend);
  const [d] = await mk(design, true);
  assert.equal((await pickCv(u.id, job))?.cvId, b.id);
  assert.equal((await pickCv(u.id, { title: "Product Designer", description: "Figma" }))?.cvId, d.id);
  assert.equal((await pickCv(u.id, { title: "Chef", description: "Cooking" }))?.cvId, d.id, "no match → default CV");

  // parseCvIntoProfile: no AI key → rules only; never overwrites fields the user already set.
  const { parseCvIntoProfile } = await import("./parse");
  await db.insert(schema.profiles).values({ userId: u.id, fullName: "Kept Name", links: { github: "https://github.com/kept" } });
  const r = await parseCvIntoProfile(u.id, "Jane Smith\njane@mail.com\ngithub.com/janes linkedin.com/in/jane\nPython, Docker");
  if (!process.env.AI_MOCK) assert.equal(r.usedAi, false);
  const [prof] = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, u.id));
  assert.equal(prof.fullName, "Kept Name");
  assert.equal(prof.email, "jane@mail.com");
  assert.equal((prof.links as Record<string, string>).github, "https://github.com/kept");
  assert.equal((prof.links as Record<string, string>).linkedin, "https://linkedin.com/in/jane");
  assert.ok(prof.skills.includes("python") && prof.skills.includes("docker"));
  assert.ok(!r.filled.includes("fullName") && r.filled.includes("email"));
} finally {
  await db.delete(schema.users).where(eq(schema.users.id, u.id));
  await sqlClient.end();
}
console.log("cv.check ok");
