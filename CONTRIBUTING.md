# Contributing to Jobingo

Thanks for helping. The most useful contributions are **new job sources** and **ATS form adapters**, because every one of them makes Jobingo work for more people.

## Setup

Follow the Quickstart in the [README](README.md). Use `DRY_RUN=true` (the default) while developing. Set `AI_MOCK=true` to run with no AI key.

## Checks

Run these before opening a PR:

```bash
npm run check          # every *.check.ts self-test (with AI_MOCK=true), then tsc --noEmit
npm run check -- --no-tsc
```

A self-test is a plain `*.check.ts` script next to the code it tests. It uses `node:assert` and exits non-zero on failure, so there is no test framework to learn. Any new logic that matters (a parser, a matcher, a scoring rule) needs one. Tests must not hit the network: save a fixture (HTML/JSON) next to it instead, as in `src/lib/sources/fixtures/`.

## Adding a job source

A source turns a query into raw jobs. The discover pipeline normalizes, dedupes and stores them.

1. Create `src/lib/sources/<name>.ts` and export a `JobSource` (the contract is in `src/lib/sources/types.ts`):

   ```ts
   import type { JobSource } from "./types";

   export const exampleSource: JobSource = {
     id: "example",
     name: "Example Jobs",
     kind: "free, public API",
     region: "global", // pk | global | remote | tech | ats: groups it in the UI
     async search(q) {
       // q: { keywords, location, remoteOnly, jobType, maxAgeDays, limit, userId }
       const res = await fetch(`https://example.com/api/jobs?q=${encodeURIComponent(q.keywords)}`, {
         signal: AbortSignal.timeout(20_000),
       });
       if (!res.ok) throw new Error(`Example HTTP ${res.status}`);
       const data = (await res.json()) as { jobs: { id: string; url: string; title: string; company: string }[] };
       return data.jobs.slice(0, q.limit).map((j) => ({
         source: "example",
         externalId: j.id,
         url: j.url,
         title: j.title,
         company: j.company,
       }));
     },
   };
   ```

   An RSS or Atom board is shorter: use `feedSource({ id, name, region, urls, map })` from `src/lib/sources/feeds.ts`, where `map` pulls the title and company out of one item.

2. Add it to `catalog()` in `src/lib/sources/catalog.ts`. The server, the extension, the Searches page and the extension's source picker all read that one list. Keep the file browser-safe (no Node, `env` or DB imports), because the extension bundles it.
3. Add a fixture check (see `more-boards.check.ts`). `npx tsx src/lib/sources/boards.check.ts --live` then runs one real query against every source in the catalog.

Rules for sources:
- Prefer official or public APIs over scraping HTML.
- Use only logged-out, public data. Never use someone's account session.
- Use timeouts (`AbortSignal.timeout`), small page counts, and respect `q.limit`.
- Don't bypass captchas or bot checks. If a site blocks you, fail with a clear error; search providers and the extension cover the gap.
- Strip HTML from descriptions and fill `postedAt`, `remote` and `jobType` when the source has them, because scoring uses them.

## Adding an ATS form adapter

Field matching (label → profile field) is shared by the extension and auto-apply in `src/lib/apply/`. An adapter adds:

- **Detection:** how to recognize the ATS from the URL or the DOM.
- **Field discovery:** how to list the form's questions (label, type, options, required), including custom widgets such as comboboxes and multi-step pages.
- **Filling:** setting values in a way the site's framework notices (input/change events, React value setters), and attaching the CV file.

Unknown questions go to the answer bank first and only then, all together in one batched call, to the AI. Never submit a form that has a captcha.

## AI usage rules

AI calls cost the user money, so:
- Rules, the answer bank and the cache come first; call AI only for what's left.
- Batch: one call for many items.
- Use `tier: "fast"` unless it's writing that someone will read.
- Use `askJson` with a zod schema, and keep a rule-based fallback when it returns `null`.

## Database changes

Edit `src/db/schema.ts`, then `npm run db:generate` and commit the new migration in `drizzle/`.

## Pull requests

- Keep PRs small and focused, one source or feature per PR.
- Describe how you tested it.
- Don't commit `.env` or any key.
