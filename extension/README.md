# Jobingo Chrome extension

Fills job applications from your Jobingo profile, answer bank and CVs. **Fill never submits: you review and click submit.** Only **Auto apply all** (started from the Jobs page) clicks Submit, after a 10-second countdown listing the answers that you can cancel (setting **Pause before submit**), never with a required field empty, and never while the server runs with `DRY_RUN=true`.

## Install

```bash
npm run ext:build          # or: node extension/build.mjs  → extension/dist
```

1. Open `chrome://extensions`, turn on **Developer mode**.
2. **Load unpacked** → pick `extension/dist`.
3. Click the Jobingo icon, set the server (default `http://localhost:3100`), sign in with your Jobingo username and password.

## Use

On an application page (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, Indeed Smart Apply, LinkedIn Easy Apply, or any form with 3+ fields) a small **Jobingo** box appears bottom-right. There are no site-specific adapters: one generic filler handles all of them (tested live on Greenhouse and Lever), including forms inside iframes.

- **Fill with Jobingo**: profile fields first (free), then your saved answers, then one AI call (your own key) for whatever is left. Your best-matching CV is attached. Green outline = filled, amber = required and needs you. Self-ID questions (gender, race, veteran, disability) are never sent to AI: they get "decline" unless you saved an answer. Work authorization and sponsorship come from your per-country list on the profile; links and referral names are never guessed. Lone checkboxes (consent) are never ticked for you: required ones are marked amber.
- **Save job**: adds the job on the current page (LinkedIn, Indeed, any page with JobPosting data) to your Jobingo jobs list.
- When you submit, answers you typed or changed are saved to your answer bank (your answers always beat AI ones) and the application is logged against its Jobingo job. If you already applied to the job, the box says when.

Multi-step forms (Workday, Easy Apply) keep filling new steps automatically after the first click.

## Develop

- `src/content.ts`: field discovery and filling (isolated world). `src/main-world.ts`: react-select bridge (page world; picks options through React's fiber because some sites ignore synthetic clicks). `src/background.ts`: all server calls. Field rules are shared with server-side auto-apply in `src/lib/apply/match.ts`.
- Tests: `npx tsx src/lib/apply/match.check.ts`, `npx tsx src/lib/ext/api.check.ts`, and the end-to-end run (loads the built extension in Chromium, fills a local fixture plus a real public form, never submits the real one):
  `node extension/build.mjs && npx tsx extension/test/e2e.ts [--real-url <application url>] [--offline]`
