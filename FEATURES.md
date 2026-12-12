# Jobingo features, and how to test each one

Every feature below lists what it does, the automated check that covers it, and how to try it by hand.

**Run everything at once**

```bash
npm run check          # every *.check.ts self-test (AI mocked), then tsc
npm run ext:build && AI_MOCK=true npx tsx extension/test/e2e.ts   # the Chrome extension in a real browser
npm run build          # production build
```

`npm run check` needs the local Postgres from the Quickstart, with migrations applied (`npm run db:migrate`). The checks create throwaway users named `test_*` and delete them when they finish. `live.check` calls real job boards over the network and takes about 3 minutes.

**Manual testing setup**

```bash
npm run build && npm run start     # web app on http://localhost:3100
npm run worker                     # scheduled jobs, in a second terminal
npm run job -- <job-id> --user <id>   # run one background job now, for one user
```

Keep `DRY_RUN=true` in `.env` while you test. Auto-apply and email sending then do everything except the final submit or send.

---

## 1. Accounts

| | |
| --- | --- |
| **What** | Username and password accounts. Every user's data is separate: CVs, keys, searches, jobs, emails. Sessions are signed cookies. |
| **Automated** | `src/lib/auth.check.ts` |
| **By hand** | Open `/register` and create an account: you land on `/welcome`, which asks for your CV (label optional, it defaults to the file name), then shows a search prefilled from the CV, then your matched jobs on `/jobs`. Sign out, then sign in at `/login`. A wrong password shows an error on the page. A second user never sees the first user's jobs. You can also create a user from the shell with `npm run user:create -- <username> <password>`. |

## 2. Profile and CVs

| | |
| --- | --- |
| **What** | You can upload several CVs (PDF or DOCX), each with the roles it targets. The first CV can fill in your profile: name, contact details, location, links, skills, and years of experience (your own "N years of experience", else the work date ranges outside the education section, overlaps counted once). Years preselect the search form's experience level and feed scoring. The CV label is optional and defaults to the file name. For each job, Jobingo picks the best CV by keyword match, without an AI call. |
| **Automated** | `src/lib/cv/cv.check.ts` covers parsing (including years and location), keyword extraction and CV picking. |
| **By hand** | On `/profile`, upload a CV and check that the profile fields fill in. Upload a second CV with different target roles. Then open a backend job and a data job: each job's detail page shows the CV Jobingo picked. |

## 3. Bring-your-own-key AI

| | |
| --- | --- |
| **What** | Supported providers are OpenAI, Anthropic, Gemini, OpenRouter, Groq, Cerebras, Mistral, DeepSeek, xAI Grok, Together, Fireworks, NVIDIA NIM, Hugging Face, Cohere, Ollama and LM Studio (both local), and any OpenAI-compatible endpoint. Each provider links to its key page from the form. Hosts that reject JSON mode are retried without it. Keys are encrypted at rest with AES-256-GCM. Each provider has a fast tier for scoring and answers and a smart tier for writing emails. Other features: a per-user daily token budget, a cache for identical prompts, and a log of every call. |
| **Automated** | Every check runs with `AI_MOCK=true`, so the paths that call the AI run without a model. |
| **By hand** | On `/keys`, add a key. An invalid key shows an error on the page instead of crashing. A free Groq or Gemini key is enough to test with. With a real key: (a) run a search, and the top jobs get AI scores with reasons; (b) on a job's page, draft an email; (c) on an application form, the extension answers a free-text question. Each call shows up in the usage view and counts toward the daily budget. |

## 4. Finding jobs

| | |
| --- | --- |
| **What** | Saved searches: keywords, location, remote only, job type, maximum age, excluded words, and which sources to use. The sources are Greenhouse, Lever, Ashby, SmartRecruiters, Workable, ATS web discovery, LinkedIn (guest), Indeed (country sites such as `pk.indeed.com` for Pakistani locations), Bayt (Pakistan and Gulf, extension only), Remotive, RemoteOK, Arbeitnow, Himalayas, Jobicy, We Work Remotely, Working Nomads, HN "Who is hiring?" and SimplifyJobs. Rozee.pk and Mustakbil aren't included: Rozee blocks every automated browser with Cloudflare, and Mustakbil has no public listing to read. Jobs are deduplicated across sources, and `/jobs` and `/browse` show one row per company and title with a "+N locations" note. A free rule-based score ranks every job, and only the top few get an AI rerank. Excluded words match the job title only (a junior role whose description mentions "senior engineers" stays); a job they hit scores 0 and sinks to the bottom. Your profile's years count even when the search's experience is "any": a job asking for more than your years + 1 loses 25 points, and senior, lead, staff or principal titles lose 35 for a junior user (under 3 years). New searches default to Pakistan + remote boards + company pages + LinkedIn and Indeed; government, testing-service and newspaper-ad boards (NJP, Punjab and Sindh portals, OTS, NTS, STS, BPSC, Jobz, Mansab…) are a separate group, off unless you pick the Government preset or tick them under **Advanced: choose boards**. Each preset picks its own boards (NGO & UN → UNjobnet, ReliefWeb, UNjobs, Impactpool, LinkedIn). On `/searches` your searches come first; **New search** opens the form in a popup, prefilled from your CV. Board errors in run results read in plain words ("Rozee.pk (blocked the server; the extension can search it)"). |
| **Automated** | `discover/discover.check.ts` (dedupe and scoring), `discover/live.check.ts` (real sources), `sources/*.check.ts` (parsers, boards, ATS discovery), `scoring/rules.check.ts`, `collapse.check.ts` (duplicate rows), `run-summary.check.ts` (friendly errors) |
| **By hand** | For Pakistan, create a search `software engineer`, location `Lahore`, sources Indeed and Bayt, and run **Find jobs now** in the extension: expect pk.indeed.com and Bayt jobs. On `/searches`, create a search such as `software engineer`, remote, with the sources Remotive, Greenhouse and Lever. Click **Run now**. Without the extension, the server runs it, and a summary appears ("N new of M found (…)"). The jobs then appear on `/jobs`, sorted by score. Filter them, open one, and set it to saved or dismissed. |

## 5. Searches run in the user's browser (server offload)

| | |
| --- | --- |
| **What** | With the extension installed, the user's own Chrome fetches their searches every 5 minutes, from their IP and with their cookies. It covers every source except ATS web discovery, which the worker runs on the server once per 6 hours after the browser's run and appends to the search's summary (`| server: …`). The server only stores and scores the jobs, and it waits an extra hour, so it only runs searches for users without the extension. **Run now** queues the search for the extension. **Find jobs now** in the popup runs all searches immediately. `SERVER_SOURCES` limits what the server fetches; `none` means only extensions fetch. |
| **Safety** | Posted jobs are validated one by one (http(s) URLs only, length caps), and a malformed job is dropped instead of failing the whole upload. A user's extension can link to a job that already exists but can never edit it. A job that's new to the pool stays private to the user who posted it, so a forged posting can't reach other users. A user can only post into their own searches. |
| **Automated** | `ext/api.check.ts` (due searches, ingest, no overwrite, private rows, idempotent re-post, cross-user isolation, applications only match the user's own or shared jobs), `discover/discover.check.ts` (server-only sources after an extension run) and `extension/test/e2e.ts`. In the e2e, **Find jobs now** fetches real Remotive, LinkedIn, Himalayas, Bayt and pk.indeed.com results from the extension and stores them. Uploads are capped by counting bytes as they arrive, not by trusting `content-length`. |
| **By hand** | Load the extension and sign in. Create a search, then click **Find jobs now** in the popup. It reports "Ran N search(es) in your browser: X new job(s)", and the jobs appear on `/jobs`. Click **Run now** on `/searches`, and it says "Queued". Set `SERVER_SOURCES=none` in `.env` and run `npm run job -- discover`: the server reports that it skipped. |

## 6. Shared caches

| | |
| --- | --- |
| **What** | When several users run the same query, there's one fetch per source. Web search results are cached in Postgres (`fetch_cache`, 6 hours), so the web app and every worker share them. Board fetches are cached in memory for 30 minutes. |
| **Automated** | `src/lib/cache.check.ts` (concurrent callers share one fetch, failures aren't cached, expiry, concurrency limit) and `src/lib/shared-cache.check.ts` (Postgres hit, miss and expiry) |

## 7. Chrome extension: autofill

| | |
| --- | --- |
| **What** | It fills application forms from your profile, the answer bank and your CVs, and attaches the right CV. It asks the AI only for questions it hasn't seen, all in one call. It learns only the answers you typed or changed before you submit, and records the application against its Jobingo job. With **Fill**, you click Submit; only **Auto apply all** (below) submits for you. Work authorization and sponsorship are answered per country from **Countries you can work in without sponsorship** on your profile (the country named in the question, else the job's location); when it can't tell, the field is left for you. Work authorization, self-ID, links and referral names never go to AI. It warns "You applied to this on <date>" on a job you already applied to, and fills forms inside iframes. Tested live on Greenhouse and Lever. Every other site (Ashby, Workday, SmartRecruiters, Workable, Indeed Apply...) uses the same generic filler, with no site-specific adapters, and isn't tested live yet. |
| **Automated** | `extension/test/e2e.ts`: a local form fixture (text fields, selects, radios, React-controlled inputs, file upload, and a field you already typed in, which it doesn't overwrite), learning on submit, and a real public Lever form that it fills but never submits. |
| **By hand** | Run `npm run ext:build`. Open `chrome://extensions`, turn on Developer mode, click **Load unpacked**, and choose `extension/dist`. Sign in from the popup. Open any Greenhouse or Lever job's apply page and click the Jobingo widget. Check the fields and the attached CV, but don't submit. |

## 7b. Extension settings

| | |
| --- | --- |
| **What** | The gear icon in the popup: background search on or off, how often (5, 15, 30 or 60 minutes), which sources this browser may fetch, the floating button, auto-fill for opened matches, multi-step filling, AI for new questions, CV attaching, and **Pause before submit** for Auto apply all (on by default). Saved in the browser and applied immediately. |
| **Automated** | `extension/test/e2e.ts` checks the settings source list matches the sources the browser runs. |
| **By hand** | Open the popup, click the gear. Turn off **Show the Jobingo button**: the panel disappears from open job pages. Untick LinkedIn and run **Find jobs now**: the summary has no LinkedIn. Turn off **Ask AI for new questions** and fill a form: only answer-bank answers appear. |

## 7b. Auto apply all (the extension submits)

| | |
| --- | --- |
| **What** | **Auto apply all** on the Jobs page hands the filtered jobs (max 100) to the extension, which opens them one at a time, fills each and **clicks Submit itself**. Before the click it shows the filled answers with a 10-second countdown and a **Cancel** button (setting **Pause before submit**, on by default; Cancel leaves the form for you to submit). It never clicks Submit while a field is `:invalid`, `aria-invalid` or required and empty: the banner names the first one and waits for you. A job you already applied to is skipped. While the server runs with `DRY_RUN=true` it fills everything, records a dry-run fill, says "Dry run: would submit" and never clicks. Multi-step forms and forms it can't finish go to **Needs attention** with the reason. |
| **Automated** | `extension/test/e2e.ts`: one tab at a time, stop, a new question asked and learned, multi-step parked, already-applied skipped, dry run never submits, pause lists answers and Cancel holds the form. |
| **By hand** | Keep `DRY_RUN=true`. On `/jobs`, filter to a couple of jobs and click **Auto apply all**: each tab fills, shows "Dry run: would submit" and closes without submitting. |

## 8. Apply to top matches (in the user's browser)

| | |
| --- | --- |
| **What** | In the popup, pick 3, 5, 10 or 20 and click **Open and fill**. Your best unapplied matches above your minimum score open in background tabs and fill themselves. A job opened in the last 7 days isn't reopened. Only a real submit removes a job for good; a skipped, failed or dry-run attempt comes back after 7 days, or sooner once you change your profile. |
| **Automated** | `ext/api.check.ts` (queue contents, and an applied job leaves the queue) and the queue step in `extension/test/e2e.ts` |
| **By hand** | Once you have scored jobs, click **Open and fill** with 3. Three tabs open and fill. Click it again: it says "No new matches". |

## 9. Server auto-apply (opt-in)

| | |
| --- | --- |
| **What** | A headless browser on the server fills hosted ATS forms that have no captcha and submits them. A job's page offers **Auto-apply** only when its form is on Greenhouse, Lever or Ashby; other jobs get **Fill with the extension**, and the action refuses them without writing an application row. It's off by default for every user. It respects a daily cap and a minimum score (the job page's **Auto-apply** button too, with a limit on browsers open at once), never applies twice to the same job, saves a screenshot of every form, and doesn't submit while `DRY_RUN=true`. Before an attempt counts as filled it checks the page itself for invalid or empty required fields; anything left (including self-ID questions without a decline option and work-authorization questions it can't answer, which never go to AI) makes it "skipped: needs you". Skipped and dry-run attempts are retried after 7 days or a profile change. Several users share one browser. A hosted instance can turn it off for everyone by leaving `auto-apply` out of `WORKER_JOBS`. |
| **Automated** | `apply/auto.check.ts` and `apply/match.check.ts`. If the browser can't launch, the run records one clear failure note instead of crashing. |
| **By hand** | Keep `DRY_RUN=true`. On `/settings`, turn on auto-apply for your user, then run `npm run job -- auto-apply --user <id>`. Check `screenshots/` and `/runs` (needs `ADMIN_USERS`). |

## 10. Contacts and cold email (off for now)

Off by default: `COLD_EMAIL=false` hides the pages and buttons, makes every cold-email action refuse, and drops the contacts and email jobs from the worker. Set `COLD_EMAIL=true` to test this section.

| | |
| --- | --- |
| **What** | The contact finder looks for recruiters and engineering leads through public web search and the company's own site. It works out the company's email pattern and checks MX records, and the mailbox over SMTP where the network allows. Emails go out from your own Gmail or Outlook (an app password), with a daily cap, a send window, minimum gaps, a suppression list, and one follow-up. Replies and bounces are read over IMAP. Emails come from a template, or from the AI in one call per email, and you review them before they're sent. |
| **Automated** | `contacts/contacts.check.ts`, `email/send.check.ts` and `email/templates.check.ts` |
| **By hand** | With `DRY_RUN=true`, open a job and find contacts (they appear on `/contacts`). Draft an email from a template, then with AI, on `/outreach`. Add your own mailbox in settings, queue one email to yourself, then run `npm run job -- email-send --user <id>` and `npm run job -- email-inbox --user <id>`. |

## 11. Tracking and background jobs

| | |
| --- | --- |
| **What** | Each job moves through new → saved → applied → interview → offer. Without the extension, **Apply** opens the posting and marks the job applying; back on the Jobingo tab a popup asks "Did you apply?", and **Yes** marks it applied and logs a manual application. On a phone, `/jobs` shows one card per job, the filters fold behind a **Filters** button, and the menu folds behind a Menu button. Every application, email and background-job run is logged; the **Runs** page is only for usernames in `ADMIN_USERS`. The worker schedules discovery, contacts, auto-apply, follow-ups, sending and inbox reading. Each job holds a Postgres lock, so two workers never run the same job twice. Users are processed in parallel (`WORKER_CONCURRENCY`). |
| **Automated** | `worker/scheduler.check.ts` |
| **By hand** | Without the extension, click **Apply** on a job, come back to the tab and answer **Yes**: the job moves to Applied and `/applications` shows a manual entry. `/applications` lists every attempt, and `/runs` (with your username in `ADMIN_USERS`) shows every job run with its result. `GET /api/health` returns the database status. `npm run job -- prune` deletes old jobs now and reports how many. |

## 12. Pruning old jobs

| | |
| --- | --- |
| **What** | A nightly job (03:30) deletes jobs posted or first seen more than `PRUNE_JOB_DAYS` (45) days ago and not seen for 14 days, unless some user saved, applied, interviewed, got an offer or was rejected for them. It also clears expired fetch cache rows, AI cache entries older than 30 days and run logs older than 30 days. |
| **Automated** | `src/lib/pipeline/prune.check.ts` |

---

## Configuration for a small VPS

```env
SERVER_SOURCES=ats-search  # extensions fetch every board; the server only runs ATS web discovery (none = not even that)
WORKER_JOBS=discover,prune   # no server auto-apply, no cold email
WORKER_CONCURRENCY=4
DB_POOL_MAX=10
```

These leave the server storing, scoring, ATS web discovery and AI calls with the user's own key.
