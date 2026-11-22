# Jobingo Chrome extension

Fills job applications from your Jobingo profile, answer bank and CVs. **It never submits: you review and click submit.**

## Install

```bash
npm run ext:build          # or: node extension/build.mjs  → extension/dist
```

1. Open `chrome://extensions`, turn on **Developer mode**.
2. **Load unpacked** → pick `extension/dist`.
3. Click the Jobingo icon, set the server (default `http://localhost:3100`), sign in with your Jobingo username and password.

## Use

On an application page (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, Indeed Smart Apply, LinkedIn Easy Apply, or any form with 3+ fields) a small **Jobingo** box appears bottom-right:

- **Fill with Jobingo**: profile fields first (free), then your saved answers, then one AI call (your own key) for whatever is left. Your best-matching CV is attached. Green outline = filled, amber = required and needs you. Self-ID questions (gender, race, veteran, disability) are never sent to AI: they get "decline" unless you saved an answer.
- **Save job**: adds the job on the current page (LinkedIn, Indeed, any page with JobPosting data) to your Jobingo jobs list.
- When you submit, what you actually typed is saved to your answer bank (your answers always beat AI ones) and the application is logged.

Multi-step forms (Workday, Easy Apply) keep filling new steps automatically after the first click.

## Develop

- `src/content.ts`: field discovery and filling (isolated world). `src/main-world.ts`: react-select bridge (page world; picks options through React's fiber because some sites ignore synthetic clicks). `src/background.ts`: all server calls. Field rules are shared with server-side auto-apply in `src/lib/apply/match.ts`.
- Tests: `npx tsx src/lib/apply/match.check.ts`, `npx tsx src/lib/ext/api.check.ts`, and the end-to-end run (loads the built extension in Chromium, fills a local fixture plus a real public form, never submits the real one):
  `node extension/build.mjs && npx tsx extension/test/e2e.ts [--real-url <application url>]`
