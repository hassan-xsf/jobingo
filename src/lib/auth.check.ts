// npx tsx src/lib/auth.check.ts — validation helpers + DB round trip (creates and deletes test_a1_* users).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { eq, like } from "drizzle-orm";
import { db, schema, sqlClient } from "@/db";
import { changePassword, checkCredentials, createUser, safeNext, usernameSchema } from "@/lib/auth";
import { signSession, verifySession } from "@/lib/session";
import { encrypt } from "@/lib/crypto";
import { resolveKey, testKey } from "@/lib/ai";

assert.equal(safeNext("/jobs?x=1"), "/jobs?x=1");
for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "", null, 5]) assert.equal(safeNext(bad), "/");
assert.equal(usernameSchema.parse("  Test_A1.x "), "test_a1.x");
for (const bad of ["ab", "a".repeat(33), "has space", "emoji😀"]) assert.ok(!usernameSchema.safeParse(bad).success, bad);

const tok = await signSession(42);
assert.equal(await verifySession(tok), 42);
assert.equal(await verifySession(tok.replace(/.$/, (c) => (c === "0" ? "1" : "0"))), null, "tampered");
assert.equal(await verifySession(await signSession(42, Date.now() - 91 * 86_400_000)), null, "expired");
assert.equal(await verifySession(tok.replace(/^42/, "43")), null, "other user id");

const name = `test_a1_${Date.now().toString(36)}`;
try {
  assert.deepEqual(await createUser("x", "password1"), { error: "Username: 3-32 characters, letters, digits, _ . -" });
  assert.ok("error" in (await createUser(name, "short")));
  const r = await createUser(name, "password123");
  assert.ok("id" in r);
  const id = r.id;
  assert.deepEqual(await createUser(name.toUpperCase(), "password123"), { error: "That username is taken" });
  const [p] = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, id));
  assert.ok(p, "profile row created");
  assert.equal(await checkCredentials(name, "password123"), id);
  assert.equal(await checkCredentials(name.toUpperCase(), "password123"), id, "case-insensitive username");
  assert.equal(await checkCredentials(name, "wrong-password"), null);
  assert.equal(await checkCredentials("nobody_here_x", "password123"), null);
  assert.equal(await changePassword(id, "wrong", "newpassword1"), "Current password is wrong");
  assert.equal(await changePassword(id, "password123", "newpassword1"), null);
  assert.equal(await checkCredentials(name, "newpassword1"), id);

  // BYOK round trip: encrypted key -> resolveKey -> testKey against a local OpenAI-compatible mock.
  let seenAuth = "";
  const server = createServer((req, res) => {
    seenAuth = req.headers.authorization ?? "";
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 5, completion_tokens: 1 } }));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;
  await db.insert(schema.aiKeys).values({ userId: id, provider: "custom", label: "mock", keyEnc: encrypt("sk-test-1234"), baseUrl: `http://127.0.0.1:${port}/v1/`, fastModel: "m-fast", isDefault: true });
  const key = await resolveKey(id, "smart");
  assert.equal(key?.apiKey, "sk-test-1234");
  assert.equal(key?.model, "m-fast", "smart falls back to fast model");
  assert.equal(key?.baseUrl, `http://127.0.0.1:${port}/v1`);
  assert.equal(await testKey(key!), "ok");
  assert.equal(seenAuth, "Bearer sk-test-1234");
  server.close();
} finally {
  await db.delete(schema.users).where(like(schema.users.username, "test_a1_%"));
  await sqlClient.end();
}
console.log("auth.check ok");
