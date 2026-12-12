// No imports: client components use this too.

const FAIL = /;\s*([\w.-]+) failed: (.*?)(?=;\s*[\w.-]+ failed: |$)/g;

/** One raw fetch error ("HTTP 403 for https://…") in plain words. */
function why(msg: string): string {
  if (/HTTP (401|403|429)\b|blocked|captcha|bot check|security check|cloudflare|forbidden/i.test(msg)) return "blocked the server; the extension can search it";
  if (/HTTP 404\b|not found/i.test(msg)) return "page not found; the board changed";
  if (/HTTP 5\d\d\b/.test(msg)) return "board was down";
  if (/time(d)? ?out|aborted|ETIMEDOUT/i.test(msg)) return "took too long";
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|fetch failed|network|socket/i.test(msg)) return "couldn't be reached";
  if (/0 jobs|layout|parse|unexpected token|json/i.test(msg)) return "returned nothing readable";
  return "failed";
}

/**
 * A search run's summary ("12 matching jobs, 3 new; rozee failed: HTTP 403 for https://…") with each board error
 * rewritten as "Rozee.pk (blocked the server; …)". `name` maps a source id to its display name.
 */
export function friendlyRunResult(summary: string, name: (id: string) => string = (id) => id): string {
  return summary
    .split(" | ")
    .map((part) => {
      const fails: string[] = [];
      let serverNone = false;
      const head = part.replace(FAIL, (_, id: string, msg: string) => {
        if (id === "server") serverNone = true;
        else fails.push(`${name(id)} (${why(msg)})`);
        return "";
      });
      return `${head}${fails.length ? `. Couldn't search ${fails.join(", ")}` : ""}${serverNone ? ". Only the Jobingo extension searches these boards" : ""}`;
    })
    .join(" | ");
}
