"use server";

import { currentUser } from "@/lib/current-user";
import { issueToken } from "@/lib/ext/auth";

/** A fresh extension token for the signed-in user; the page hands it to the extension (components/extension.tsx). */
export async function extensionToken(): Promise<{ token: string; user: string }> {
  const user = await currentUser();
  return { token: await issueToken(user.id, "extension (connected from the site)"), user: user.username };
}
