<p align="center">
  <a href="https://jobingo.ihassn.com"><img src="docs/logo.svg" alt="Jobingo logo" width="110"></a>
</p>

<h1 align="center">Jobingo</h1>

<p align="center">Open-source job hunting that runs on your own server, with your own AI key.</p>

<p align="center">It searches 100+ job boards, ranks every posting against your CV, fills application forms in Chrome and keeps track of where you applied.</p>

<p align="center">
  <a href="https://jobingo.ihassn.com"><img src="https://img.shields.io/badge/Live-jobingo.ihassn.com-34d399?style=flat-square" alt="Live"></a>
  <img src="https://img.shields.io/badge/version-0.1-blue?style=flat-square" alt="Version 0.1">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green?style=flat-square" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Next.js-15-black?style=flat-square&logo=next.js" alt="Next.js 15">
  <img src="https://img.shields.io/badge/PostgreSQL-15%2B-336791?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL">
</p>

<br />

## Screenshots

<p align="center">
  <img src="docs/images/overview.png" alt="Overview page" width="49%">
  <img src="docs/images/jobs.png" alt="My jobs, scored and sorted by fit" width="49%">
</p>
<p align="center">
  <img src="docs/images/browse.png" alt="Browse every job in the index" width="49%">
  <img src="docs/images/searches.png" alt="Saved searches" width="49%">
</p>

## What it is

Jobingo is a web app and a Chrome extension for people who apply to a lot of jobs. You upload your CVs and save a few searches. Every few hours it pulls new postings from job boards, drops duplicates, scores each job against your CV and shows the best fits first. From there you apply in Chrome, where the extension fills the form for you.

It started with the Pakistani job market in mind (Rozee.pk, government portals, testing services, UN and NGO listings), and the remote and global boards work from anywhere.

You don't need an AI key to use it. Scoring and CV matching are rule-based and free. Add a key and the AI reranks your top matches and answers new application questions, in as few calls as possible.

Status: early (v0.1). Expect rough edges. Issues and PRs are welcome.

## Features

### Finds jobs on 100+ boards

| Group | Examples |
| --- | --- |
| Pakistan and the Gulf | Rozee.pk, Mustakbil, BrightSpyre, CareerOkay, Bayt, NaukriGulf, GulfTalent |
| Government, testing services and NGOs | National Jobs Portal, Punjab and Sindh job portals, NTS, OTS, STS, UN Jobs, ReliefWeb |
| Global | LinkedIn and Indeed (public, logged-out search), Glassdoor, ZipRecruiter, Wellfound, Reed, SEEK, Naukri |
| Remote | Remotive, RemoteOK, We Work Remotely, Himalayas, Working Nomads, Jobicy, Arc.dev |
| Company career pages | Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable and five more ATS platforms, through their public APIs |
| Startups and tech | Y Combinator, HN "Who is hiring?", SimplifyJobs internship lists |

The server fetches about two thirds of these itself. The rest (Glassdoor, ZipRecruiter, Bayt and other sites that block datacenter IPs) are fetched by the Chrome extension from your own browser and IP, so those sites see a normal visitor. A background job also searches the web every 3 hours for company career boards Jobingo hasn't seen yet and adds them.

The same posting often shows up on three or four boards. Jobingo keeps one copy.

### Ranks jobs against your CV

Upload a few CVs, each aimed at a kind of role (say, one for backend work and one for data). Every job gets a free rule-based fit score, and Jobingo picks the CV that matches it best. Jobs above your experience level are hidden. It never rewrites your CV or invents experience.

### Uses your AI key sparingly

Bring a key from OpenAI, Anthropic, Google Gemini, Groq, OpenRouter, Mistral, DeepSeek, xAI and seven other hosted providers, point it at any OpenAI-compatible endpoint, or run a local model with Ollama or LM Studio. Gemini, Groq, Cerebras, Mistral, OpenRouter and Hugging Face have free tiers. Keys are encrypted at rest with AES-256-GCM.

The AI only sees work the rules can't do. Only your top few matches get an AI rerank, and they share one call. Every answer to an application question goes into an answer bank and is reused, so the AI is asked only about questions it hasn't seen. Identical prompts come from a cache, and each user has a daily token budget.

### Fills applications in Chrome

The extension fills application forms: text fields, dropdowns, radio buttons, file uploads, forms inside iframes. It attaches the CV that fits the job and answers from your profile and answer bank. Work authorization, sponsorship and self-ID questions are never guessed. It has been tested on live Greenhouse and Lever forms; other sites use the same generic filler and are less tested.

- Fill: the extension fills the page you're on, you check it and click Submit.
- Open and fill: pick 3 to 20 of your best matches and they open in background tabs, already filled.
- Auto apply all: the extension works through your filtered jobs one tab at a time and submits each one after a 10-second countdown you can cancel. It stops when a required field is empty and never applies twice to the same job.
- Server auto-apply (opt-in): a headless browser on the server fills and submits ATS forms that have no captcha, with a daily cap and a screenshot of each form.

Everything runs in dry-run mode (`DRY_RUN=true`) until you switch it off, so nothing is submitted by accident.

### Tracks every application

Each job moves through new, saved, applied, interview and offer. Application attempts, emails and background runs are all logged, so you can see which CV and which source actually get replies. A nightly job prunes old postings you never touched.

### Cold email (off by default)

With `COLD_EMAIL=true`, Jobingo finds recruiters and hiring managers through public web search, works out the company's email format and checks it against MX records. It sends from your own Gmail or Outlook with a daily cap, a follow-up and reply tracking over IMAP. You review each email before it goes out.

## How it works

```mermaid
flowchart LR
  B[Job boards and<br/>company ATS APIs] --> D[discover<br/>normalize + dedupe]
  X[Chrome extension<br/>searches from your browser] --> D
  D --> S[score<br/>rules, then AI on the top few]
  S --> J[(Postgres)]
  J --> F[Chrome extension<br/>fills and submits forms]
  J --> A[server auto-apply<br/>opt-in]
  J --> C[contacts + cold email<br/>off by default]
  CV[CVs, profile,<br/>answer bank] -.-> S
  CV -.-> F
```

There are two processes. The web app (Next.js) serves the pages and the API the extension talks to. The worker runs the scheduled jobs: searching, scoring, discovering new company boards, auto-apply, email and cleanup. Each job takes a Postgres advisory lock, so running more than one worker is safe.

When the extension is installed, it checks every 5 minutes for searches that are due, runs them from your browser and posts the results back; the server only stores and scores them. For users without the extension, the worker runs their searches every 6 hours.

## Tech stack

1. Next.js 15 (App Router, server actions) and React 19
2. TypeScript
3. PostgreSQL with Drizzle ORM
4. Tailwind CSS
5. Playwright, for Indeed and server auto-apply
6. Chrome extension (Manifest V3, bundled with esbuild)
7. node-cron for the worker; Nodemailer and ImapFlow for email

## Project layout

```
src/app/              web app pages and server actions
src/app/api/ext/      endpoints the Chrome extension calls
src/db/               Drizzle schema (migrations live in drizzle/)
src/lib/sources/      one file per job board, plus the catalog that lists them
src/lib/ai/           bring-your-own-key AI client for every provider
src/lib/cv/           CV parsing, keyword matching, picking a CV per job
src/lib/apply/        form filling shared by the extension and server auto-apply
src/lib/contacts/     contact finder and email patterns
src/lib/pipeline/     background job registry and runner
worker/               the scheduler that runs those jobs
extension/            the Chrome extension
scripts/              migrations, user creation, one-off job runs, self-tests
deploy/               systemd units, Cloudflare tunnel and backup script for a single VM
```

## Installation

You need Node 20 or newer (22 LTS recommended) and PostgreSQL 15 or newer.

1. Clone the repo and install dependencies.

   ```bash
   git clone https://github.com/hassan-xsf/jobingo.git
   cd jobingo
   npm install
   npx playwright install chromium
   ```

2. Start Postgres. Docker is quickest:

   ```bash
   docker compose up -d postgres   # user, password and database are all "jobingo"
   ```

   Or use a local install:

   ```bash
   psql -U postgres -c "CREATE ROLE jobingo LOGIN PASSWORD 'change-me'"
   psql -U postgres -c "CREATE DATABASE jobingo OWNER jobingo"
   ```

3. Copy `.env.example` to `.env`, then set `DATABASE_URL` and `APP_SECRET`. Generate the secret with:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

4. Run the migrations, then start the app and the worker in two terminals.

   ```bash
   npm run db:migrate
   npm run dev      # http://localhost:3100
   npm run worker
   ```

5. Open http://localhost:3100/register and create an account. A short guide asks for your CV and suggests a first search based on it.

### Chrome extension

```bash
npm run ext:build
```

Open `chrome://extensions`, turn on Developer mode, click Load unpacked and choose `extension/dist`. Then sign in from the extension popup with your server URL, username and password. A running server also offers a ready-made zip on its Extension page.

## Configuration

These are the settings most people change. `.env.example` lists all of them with comments.

| Variable | Default | What it does |
| --- | --- | --- |
| `DATABASE_URL` | required | Postgres connection string. |
| `APP_SECRET` | required | Signs sessions and encrypts saved API keys. Changing it signs everyone out and makes saved keys unreadable. |
| `APP_URL` | `http://localhost:3100` | Public URL of the app. |
| `DRY_RUN` | `true` | Fill forms and render emails, but never submit or send. |
| `SEARXNG_URL` | empty | A SearXNG instance for web search. Without it, DuckDuckGo is used (free, rate limited). |
| `ADMIN_USERS` | empty | Usernames that can see the Runs page with every background job. |
| `COLD_EMAIL` | `false` | Turns on contacts and cold email. |
| `SERVER_SOURCES` | all | Which boards the server may fetch. `none` leaves searching to the extension, which suits a small VPS. |
| `JOOBLE_API_KEY` | empty | Optional free Jooble partner key, which adds Jooble as a server source. |
| `AI_MOCK` | `false` | Replaces every AI call with a mock, for tests. |

To run background jobs by hand:

```bash
npm run worker -- --help            # every job and its schedule
npm run worker -- --once discover   # run one job now and exit
npm run job -- discover --user 1    # run one job for one user
```

## Responsible use

You are responsible for how you use Jobingo.

- LinkedIn's and Indeed's terms restrict automated access. Jobingo only reads their public, logged-out pages and never signs in to your account there, but keep volumes modest.
- Forms with a captcha are never submitted automatically. They are left for you to finish.
- If you use cold email, follow CAN-SPAM, GDPR/PECR and CASL. Write to individuals about a specific role, send from your real identity and honour opt-outs.
- The AI is told never to invent experience. Read what it writes before you send it.

## How to contribute

New job sources and form-filling fixes help the most. [CONTRIBUTING.md](CONTRIBUTING.md) shows how to add a board, and [FEATURES.md](FEATURES.md) explains how to test each feature.

1. Fork the repo.
2. Create a branch: `git checkout -b feature/my-board`.
3. Make your changes and run `npm run check` (self-tests and type check).
4. Commit: `git commit -m "feat: add my board"`.
5. Push: `git push origin feature/my-board`.
6. Open a pull request.

## License

[MIT](LICENSE)
