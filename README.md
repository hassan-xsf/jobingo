# Jobingo

**Open-source, bring-your-own-key job hunting.** Jobingo finds jobs across many boards, scores each one against your CVs, autofills the application form, and finds someone at the company to email, all from your own machine and with your own AI key.

Volume matters, but sending hundreds of identical, irrelevant applications gets you ignored and gets your accounts banned. So Jobingo filters hard before it applies, and **you approve what gets sent.** Everything runs in dry-run mode until you switch it off.

> Status: early (v0.1). Expect rough edges. Issues and PRs are welcome.

---

## Features

### Find jobs everywhere
| Source | How |
| --- | --- |
| **Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Breezy, Recruitee, Workday, BambooHR, Teamtailor, Zoho Recruit** | Their public job-board APIs: free, structured and stable. A seed list of companies ships with the app, and discovery keeps adding more. |
| **ATS web discovery** | Free web search (self-hosted [SearXNG](https://github.com/searxng/searxng), with DuckDuckGo as fallback) for queries like `site:jobs.lever.co "react intern"`, to find company boards you didn't know about. The `ats-discover` worker job also searches every ATS host for Pakistani cities and remote every 3 hours and adds each new board it sees. |
| **Jooble API** (optional) | Jooble's free partner API, server-side, when `JOOBLE_API_KEY` is set (request a key at [jooble.org/api/about](https://jooble.org/api/about)). Without a key the source is left out. Careerjet's API isn't used: its v4 API wants each end user's IP and browser, which a shared server fetch doesn't have, and the old public API is closed. |
| **LinkedIn** | LinkedIn's public, logged-out guest job search. No account is used. |
| **Indeed** | A real browser, with a web-search fallback when Indeed shows a security check. Pakistani (and UAE, Saudi, Indian, UK, Canadian, Australian, German) locations use that country's site, e.g. `pk.indeed.com`. |
| **Rozee.pk, BrightSpyre, CareerOkay** | Pakistani job boards, from their logged-out search pages. |
| **Bayt** | Pakistan and Gulf (UAE, Saudi, Qatar…) listings. Fetched only by the extension, because Bayt blocks server requests. |
| **Talent.com, SimplyHired, Reed, Landing.jobs** | Big aggregators and national boards. Talent.com picks the country site from the search location (`pk.talent.com` for Pakistan); SimplyHired is US, Reed is UK, Landing.jobs is European tech. |
| **Remotive, RemoteOK, Arbeitnow, Himalayas, Jobicy, We Work Remotely, Working Nomads, Remote First Jobs, Jobspresso, NoDesk, Arc.dev** | Public remote-job APIs, listing pages and RSS feeds. Most accept applicants from Pakistan. |
| **Y Combinator jobs, Python.org, LaraJobs, VueJobs** | Startup and stack-specific boards. |
| **HN "Who is hiring?"** | The monthly thread, via the Algolia API. |
| **SimplifyJobs internship lists** | The community-maintained GitHub lists of internships and new-grad roles. |

**Saved searches** (keywords, location, remote only, internship or full-time, maximum age, excluded words, which sources to use) run on a schedule. Jobs are deduplicated across sources, because the same posting often shows up on three or four boards.

**Searches run in your browser when the extension is installed.** Every 5 minutes the extension asks the server which of your searches are due (each runs every 6 hours) and fetches them from your own browser and IP. That covers every source except ATS web discovery, which the server still runs for you once per 6 hours after your browser's run (it needs the server's search engine). The extension posts the raw jobs back, and the server only stores and scores them. LinkedIn and Indeed see a normal visitor instead of a datacenter IP, and the server does almost no scraping. Click **Find jobs now** in the popup to run all your searches at once. Chrome has to be open. The server worker waits an extra hour, so it only runs searches for users without the extension, or whose Chrome was closed (a search not run for 7 hours).

### Your CVs, picked per job
Upload several CVs, each aimed at a kind of role (for example "backend, node, api" and "data, python, ml"). Jobingo picks the best CV for each job by keyword matching, with no AI call. It never rewrites your CV and never invents experience.

### AI that doesn't drain your tokens
Bring your own key: **OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Cerebras, Mistral, DeepSeek, xAI Grok, Together, Fireworks, NVIDIA NIM, Hugging Face, Cohere, Ollama and LM Studio (local, free), or any OpenAI-compatible endpoint.** Gemini, Groq, Cerebras, Mistral, OpenRouter and Hugging Face all have free tiers. Keys are encrypted at rest (AES-256-GCM).

- **Rules first.** Jobs get a free rule-based fit score. Only the top few above a threshold get an AI rerank, all batched into one call.
- **Answer bank.** Every application question you (or the AI) answer is saved and reused, so the AI only ever sees questions that are genuinely new.
- **Cache.** Identical prompts are answered from the database instead of calling the model again.
- **Batching.** One call covers all the unknown fields on a form, never one call per field.
- **Fast and smart tiers.** A cheap model does classification and scoring; a better model is used only for writing emails.
- **Daily token budget** per user, with every call logged in the AI usage view.

### Apply
- **Chrome extension.** Autofills application forms with one generic filler (labels, selects, radios, checkboxes, react-select comboboxes, file uploads, forms inside iframes). Tested live on **Greenhouse and Lever**; Ashby, Workday, SmartRecruiters, Workable, Indeed Apply and other sites use the same filler and are not yet tested on live forms (there are no site-specific adapters). It attaches the right CV and fills from your profile and the answer bank, asking the AI only for new questions. Work authorization, sponsorship, self-ID questions, links and referral names are never guessed by AI. With **Fill**, **you review the form and click Submit.** It can also save the job you're looking at into Jobingo.
- **Auto apply all (extension, submits for you).** From the Jobs page, the extension works through the filtered jobs one tab at a time: it opens each one, fills it and **clicks Submit itself**. Before it clicks it shows the filled answers with a 10-second countdown and a **Cancel** button (setting **Pause before submit**, on by default). It never submits while a required or invalid field is left (it asks you instead), never submits a job you already applied to, and while the server runs with `DRY_RUN=true` it stops at "Dry run: would submit" and sends nothing. Multi-step forms and anything it can't finish go to Needs attention.
- **Apply to top matches from the extension.** In the popup, pick 3, 5, 10 or 20 and click **Open and fill**. Your best unapplied matches open in background tabs in your own browser and fill themselves. You go through the tabs and click Submit. This puts no browser load on the server, and it runs on your own IP with your own logins.
- **Server auto-apply (opt-in, per user).** A headless browser on the server fills and submits hosted ATS forms that have no captcha. A hosted instance can turn it off for everyone with `WORKER_JOBS` (leave out `auto-apply`). It respects a daily cap and a minimum fit score, takes a screenshot of every form, and runs dry by default.

### Cold email the people who hire (off for now)
Turned off by default (`COLD_EMAIL=false`): the pages, buttons, actions and worker jobs are all disabled. Set `COLD_EMAIL=true` to turn it on.
- **Contact finder.** Finds recruiters, hiring managers and engineering leads at a company through public web search, plus emails published on the company's own site.
- **Email patterns.** Works out the company's address format (`first.last@`, `first@` …) from known addresses, then checks the MX records and, where the network allows it, the mailbox over SMTP.
- **Sending.** Uses **your own Gmail/Outlook** (an app password) with a daily cap, a send window, minimum gaps between emails, a suppression list, one follow-up, and reply/bounce tracking over IMAP. Emails are written from a template, or by AI in a single call per email, and you review them before they go out.

### Track everything
Each job moves through new → saved → applied → interview → offer, with every application attempt, email and background job run logged, so you can see which CV, source and template actually gets replies.

A nightly **prune** job deletes jobs posted more than `PRUNE_JOB_DAYS` (default 45) ago that haven't been seen for 14 days, unless you saved or applied to them, plus expired caches and month-old run logs.

---

## Quickstart

Requirements: **Node 20+** (22 LTS recommended) and **PostgreSQL 15+** (local install, or Docker).

### 1. Database

Local Postgres (psql as a superuser):

```bash
psql -U postgres -c "CREATE ROLE jobingo LOGIN PASSWORD 'change-me'"
psql -U postgres -c "CREATE DATABASE jobingo OWNER jobingo"
```

Or with Docker:

```bash
docker compose up -d postgres     # Postgres 17 on 127.0.0.1:5432, user/password/db = jobingo
```

### 2. App

```bash
git clone <this repo> jobingo && cd jobingo
cp .env.example .env              # set DATABASE_URL and APP_SECRET (see below)
npm install
npx playwright install chromium   # browser for Indeed and auto-apply
npm run db:migrate
npm run dev                       # http://localhost:3100
npm run worker                    # background jobs, in a second terminal
```

Generate an `APP_SECRET` with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 3. First run

1. Open **http://localhost:3100/register** and create an account. From the command line, `npx tsx scripts/create-user.ts <username> <password>` does the same.
2. **Welcome:** registering opens a two-step guide: upload your CV, then confirm a search prefilled from it (roles, location, experience). You land on your matched jobs.
3. **Jobs:** review the scored results and apply with the extension, or email a contact.
4. **AI keys (optional):** add a key and click *Test*. A free Gemini or Groq key is enough; Ollama works with no key.
5. **Runs:** add your username to `ADMIN_USERS` to see background job runs.

### Chrome extension

```bash
npm run ext:build
```

Then open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose `extension/dist`. Open the extension popup and sign in with your server URL (`http://localhost:3100`), username and password.

The gear icon in the popup opens the extension's settings, which are saved in this browser:

| Setting | Default | What it does |
| --- | --- | --- |
| Search in the background | on | Runs your due searches from this browser. Off: only **Find jobs now** runs them. |
| Check every | 5 min | 5, 15, 30 or 60 minutes between background checks. |
| Sources this browser may use | all | Untick a site (e.g. LinkedIn) to never fetch it from this browser. |
| Show the Jobingo button | on | The floating panel on job and application pages. |
| Auto-fill opened matches | on | Tabs from **Open and fill** fill themselves. |
| Keep filling multi-step forms | on | Fills each new step on Workday or Easy Apply. |
| Ask AI for new questions | on | Off: answers come only from your answer bank. |
| Attach my best CV | on | Attaches the CV that best matches the job. |
| Pause before submit | on | Auto apply all lists the answers and counts down 10 s before it clicks Submit; Cancel leaves the form to you. |

---

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `DATABASE_URL` | (required) | Postgres connection string. |
| `APP_URL` | `http://localhost:3100` | Public base URL, used for redirects and links. |
| `APP_SECRET` | (required) | Signs login sessions and encrypts stored API keys and mailbox passwords. **Changing it signs everyone out and makes saved keys unreadable.** |
| `SEARXNG_URL` | (empty) | A SearXNG instance with the JSON format enabled. Free and unlimited. Without it, DuckDuckGo is used; it's free but rate limited. Users can add Serper or Brave keys in Settings. |
| `DRY_RUN` | `true` | `true` fills forms and renders emails but **never submits or sends.** |
| `PLAYWRIGHT_HEADLESS` | `true` | `false` lets you watch the browser work. |
| `AI_MOCK` | `false` | `true` replaces every AI call with a built-in mock (tests/CI). |
| `COLD_EMAIL` | `false` | `true` turns on contacts and cold email (pages, actions, worker jobs). |
| `ADMIN_USERS` | (empty) | Comma-separated usernames that see the **Runs** page (background jobs for every user) and can run jobs from it. Everyone else gets a 404 and no nav link. Empty = nobody. |
| `JOOBLE_API_KEY` | (empty) | Optional free [Jooble partner API](https://jooble.org/api/about) key. Set, it adds the server-only `jooble-api` source; empty, the source is skipped. |

Worker-only variables:

| Variable | Default | Description |
| --- | --- | --- |
| `WORKER_JOBS` | all | Comma-separated jobs this worker runs, e.g. `discover,email-send`. |
| `CRON_<JOB>_SCHEDULE` | registry | Overrides one job's schedule, e.g. `CRON_EMAIL_SEND_SCHEDULE="*/10 * * * *"`. |
| `WORKER_SHUTDOWN_TIMEOUT_MS` | `120000` | How long the worker waits for running jobs on SIGINT/SIGTERM. |
| `TZ` | system | Timezone for cron schedules. |
| `WORKER_CONCURRENCY` | `8` | Users processed in parallel per job. Each user's own sends and applications stay one at a time. |
| `APPLY_CONCURRENCY` | `3` | Server auto-apply browser tabs open at once (about 150 MB each). |
| `DB_POOL_MAX` | `20` | Postgres connections per process (web and worker each have their own pool). |
| `PRUNE_JOB_DAYS` | `45` | The nightly `prune` job deletes jobs older than this that nobody saved or applied to. |
| `SERVER_SOURCES` | all | Comma-separated source ids the server itself may fetch for users without the extension, for example `greenhouse,lever,remotive`. `none` turns server discovery off, so only users' extensions find jobs. On a small VPS, use `none` or the light API sources, and leave out `linkedin` and `indeed`. |

Many users with the same search share one fetch per source. Web search results are cached for 6 hours in Postgres (`fetch_cache`), so the web app and every worker share them. Company job boards are cached for 30 minutes inside each process.

### Running jobs

```bash
npm run worker                    # schedule every job; logs one line per run
npm run worker -- --help          # schedule table
npm run worker -- --once discover # run one job now and exit
npm run job -- all                # every job once, in pipeline order
npm run job -- discover --user 1 --limit 5
```

Each job takes a Postgres advisory lock, so a job never runs twice at once, even with several workers. Every run is recorded under **Runs** (visible to `ADMIN_USERS`).

---

## Architecture

```mermaid
flowchart LR
  subgraph Sources
    ATS[Greenhouse / Lever / Ashby /<br/>SmartRecruiters / Workable APIs]
    WEB[ATS web discovery<br/>SearXNG / DuckDuckGo]
    LI[LinkedIn guest]
    IN[Indeed]
    RM[Remotive / RemoteOK /<br/>Arbeitnow / HN / SimplifyJobs]
  end
  Sources --> D[discover<br/>normalize + dedupe]
  D --> S[scoring<br/>rules, then AI rerank top N]
  S --> J[(jobs + user_jobs<br/>Postgres)]
  BR[Chrome extension<br/>runs searches in your browser] --> D
  J --> EXT[Chrome extension<br/>autofill; Auto apply all submits<br/>after a cancellable countdown]
  J --> AA[auto-apply<br/>opt-in, dry run]
  J --> C[contact finder<br/>search + patterns + MX]
  C --> E[cold email<br/>your mailbox, caps, follow-ups]
  E --> IMAP[reply / bounce tracking]
  CV[Your CVs + profile<br/>+ answer bank] -.-> S
  CV -.-> EXT
  CV -.-> AA
  CV -.-> E
```

| Part | Where |
| --- | --- |
| Web app (Next.js 15, server actions) | `src/app` |
| Database schema (Drizzle) | `src/db/schema.ts`, migrations in `drizzle/` |
| Job sources | `src/lib/sources` |
| BYOK AI client | `src/lib/ai` |
| Answer bank | `src/lib/answers.ts` |
| Background jobs | `src/lib/pipeline` (registry + runner), `worker/` (scheduler) |
| Chrome extension | `extension/` |

---

## Responsible use

Jobingo is a tool, and you are responsible for how you use it.

- **Site terms.** LinkedIn's and Indeed's terms of service restrict automated access. Jobingo uses only logged-out, public pages, never logs in to those sites, and never automates your LinkedIn or Indeed account. Automated use may still break their terms, so use it at your own risk and keep volumes modest.
- **No captcha bypass.** A form with a captcha is never auto-submitted; it is left for you to finish in the extension.
- **Rate limits.** Sources are fetched politely with timeouts and small page counts. Don't crank the schedules up.
- **Cold email laws.** Follow CAN-SPAM (US), GDPR/PECR (EU/UK) and CASL (Canada). Email individuals about a specific, relevant role, send from your real identity, honour opt-outs (the suppression list), and keep volume low. Gmail and Outlook will flag a mailbox that blasts strangers.
- **Dry run by default.** `DRY_RUN=true` until you deliberately turn it off.
- **Honesty.** Answers come from your own profile and CVs. The AI is told never to invent experience. Review what it writes.

---

## Roadmap

- More ATS adapters (iCIMS, Jobvite, Personio)
- Per-source and per-CV response-rate analytics
- Interview tracking and calendar reminders
- Firefox extension
- One-command Docker setup for the whole stack

## Contributing

Contributions are welcome: new job sources and ATS adapters especially. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
