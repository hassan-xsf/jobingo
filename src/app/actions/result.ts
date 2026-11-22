/** What every server action returns to its form. */
export interface ActionResult {
  ok: boolean;
  error?: string;
  message?: string;
}

export type FormAction = (prev: ActionResult | null, formData: FormData) => Promise<ActionResult>;

export const ok = (message?: string): ActionResult => ({ ok: true, message });
export const fail = (error: string): ActionResult => ({ ok: false, error });

export function toFailure(err: unknown): ActionResult {
  const msg = err instanceof Error ? err.message : String(err);
  if (/ECONNREFUSED|DATABASE_URL/i.test(msg)) return fail(`Database unavailable: ${msg}`);
  return fail(msg);
}

export function zodMessage(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  const issue = error.issues[0];
  if (!issue) return "Invalid input";
  const path = issue.path.map(String).join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}
