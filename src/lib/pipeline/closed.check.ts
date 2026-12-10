// Self-check against the real DB with a local HTTP server: npx tsx src/lib/pipeline/closed.check.ts
process.env.AI_MOCK = "true";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { inArray, like } from "drizzle-orm";

const { db, schema, sqlClient } = await import("@/db");
const { checkClosed, classify, closeStale } = await import("./closed");

const u = "https://boards.greenhouse.io/acme/jobs/1";
assert.equal(classify(404, u, u, ""), "closed");
assert.equal(classify(200, u, "https://boards.greenhouse.io/acme?error=true", "<h1>Jobs</h1>"), "closed");
assert.equal(classify(200, u, "https://boards.greenhouse.io/", ""), "closed", "sent to the home page");
assert.equal(classify(200, u, u, "<p>No longer accepting applications</p>"), "closed");
assert.equal(classify(200, u, u, "<p>This job has expired.</p>"), "closed");
assert.equal(classify(200, u, u, "<h1>Engineer</h1><script>t={closed:'This job has expired'}</script>"), "open", "text inside scripts ignored");
assert.equal(classify(200, u, u, "<h1>Engineer</h1><p>Apply now</p>"), "open");
assert.equal(classify(403, u, u, ""), "unknown");
assert.equal(classify(503, u, u, ""), "unknown");

const pages: Record<string, [number, string]> = { "/gone": [404, ""], "/filled": [200, "<p>This position has been filled</p>"], "/live": [200, "<h1>Welder</h1>"], "/blocked": [403, ""] };
const server = createServer((req, res) => {
  const [status, body] = pages[req.url ?? ""] ?? [500, ""];
  res.writeHead(status, { "content-type": "text/html" }).end(body);
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const CO = `Test Closed Co ${Date.now()}`;
try {
  const old = new Date(Date.now() - 5 * 86_400_000);
  const rows = await db
    .insert(schema.jobs)
    .values(Object.keys(pages).map((p) => ({ source: "test", fingerprint: `${CO}|${p}`, url: `${base}${p}`, title: p, company: CO, lastSeenAt: old })))
    .returning({ id: schema.jobs.id, url: schema.jobs.url });
  const r = await checkClosed(10, rows.map((x) => x.id));
  assert.deepEqual(r, { closed: 2, open: 1, unknown: 1 });
  const after = await db.select().from(schema.jobs).where(inArray(schema.jobs.id, rows.map((x) => x.id)));
  const by = (p: string) => after.find((a) => a.url.endsWith(p))!;
  assert.ok(by("/gone").closed && by("/filled").closed && !by("/live").closed && !by("/blocked").closed);
  assert.ok(by("/live").lastSeenAt > old, "a live page counts as still listed");
  assert.ok(after.every((a) => a.checkedAt), "every page marked checked");

  const aged = new Date(Date.now() - 60 * 86_400_000);
  const [stale, listed] = await db
    .insert(schema.jobs)
    .values([
      { source: "test", fingerprint: `${CO}|stale`, url: `${base}/stale`, title: "stale", company: CO, postedAt: aged, lastSeenAt: old },
      { source: "test", fingerprint: `${CO}|listed`, url: `${base}/listed`, title: "listed", company: CO, postedAt: aged },
    ])
    .returning({ id: schema.jobs.id });
  assert.ok((await closeStale()) >= 1);
  const ages = await db.select().from(schema.jobs).where(inArray(schema.jobs.id, [stale.id, listed.id]));
  assert.ok(ages.find((a) => a.id === stale.id)!.closed, "old and not listed lately: closed");
  assert.ok(!ages.find((a) => a.id === listed.id)!.closed, "old but a board still lists it: open");
  console.log("closed.check ok");
} finally {
  server.close();
  await db.delete(schema.jobs).where(like(schema.jobs.company, CO));
  await sqlClient.end();
}
