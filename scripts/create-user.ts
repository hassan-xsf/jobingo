import "../src/lib/load-env";
import { eq } from "drizzle-orm";
import { db, schema, sqlClient } from "../src/db";
import { hashPassword } from "../src/lib/crypto";

// npx tsx scripts/create-user.ts <username> <password>
const [username, password] = process.argv.slice(2);
const name = username?.trim().toLowerCase() ?? "";
let code = 0;
if (!/^[a-z0-9_.-]{3,32}$/.test(name) || !password || password.length < 8) {
  console.error("Usage: npx tsx scripts/create-user.ts <username> <password>\n  username: 3-32 chars [a-z0-9_.-], password: 8+ chars");
  code = 2;
} else if ((await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, name))).length) {
  console.error(`User "${name}" already exists`);
  code = 1;
} else {
  const id = await db.transaction(async (tx) => {
    const [u] = await tx.insert(schema.users).values({ username: name, passwordHash: hashPassword(password) }).returning({ id: schema.users.id });
    await tx.insert(schema.profiles).values({ userId: u.id });
    return u.id;
  });
  console.log(`Created user "${name}" (id ${id})`);
}
await sqlClient.end();
process.exit(code);
