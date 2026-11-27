# TestSherlock: Project Guide (end to end)

This guide explains **everything** in simple words: what was done, what was installed, what every file does, how to run it, and how to check it yourself. Read it from top to bottom once and you will be able to explain the whole project.

---

## 1. What is TestSherlock? (in one minute)

You run Playwright tests. Some fail. Normally you open each failure and work out:
*is the app broken, is my test wrong, is the test data missing, is the server down, or is the test just flaky?*

TestSherlock does that for you:

1. While tests run, it **records evidence**: API calls, network requests, console errors, page crashes, and what was on the screen.
2. After the run, it **numbers the evidence** (E1, E2, E3…).
3. **Rules** check the obvious things (for example "passed on retry" = flaky).
4. **An AI model** (free **Groq** or **Gemini**, or paid **Claude**) reads the evidence and decides the category. It **must cite evidence IDs**.
5. A **guardrail** rejects any AI answer that cites evidence that doesn't exist.
6. It gives the whole run a **GO / NO-GO / INCONCLUSIVE** verdict and writes an **HTML report**.
7. Because the demo app has **known fake bugs**, it can also **measure its own accuracy**.

---

## 2. The process we followed

### Phase 0: Laptop check (done by you)

| Check | Command | Result |
|---|---|---|
| Node.js | `node -v` | v22.14.0 ✅ |
| npm | `npm -v` | 11.2.0 ✅ |
| Git | `git --version` | 2.49.0 ✅ |
| Git name / email | `git config --global user.name` / `user.email` | set ✅ (personal Gmail) |
| VS Code | `code --version` | 1.145.0 ✅ |
| Playwright extension | VS Code → Extensions → "Playwright Test for VSCode" | installed ✅ |
| GitHub account | github.com | ✅ |

### Phase 1: Project setup (done by you)

| Step | Command | Why |
|---|---|---|
| Create folder | `C:\playwright javascript\testSherlock` | project home |
| Start Git | `git init` | track every change |
| Install Playwright | `npm init playwright@latest` (TypeScript, `tests`, GitHub Actions = yes, browsers = yes) | test framework + browsers |
| Check it works | `npx playwright test` → 6 passed | sample tests |
| Install libraries | `npm install express @anthropic-ai/sdk zod dotenv` | demo app, Claude, schema check, `.env` |
| Install dev tools | `npm install -D @types/express tsx` | run TypeScript directly, Express types |

### Phases 2–7: Building TestSherlock

| Phase | What was built | Main files |
|---|---|---|
| 2 | **DemoMart demo app** + fault injection | `demo-app/*`, `faults/demo-profile.json` |
| 3 | **20 Playwright tests** (10 UI, 10 API) + evidence fixture | `tests/*` |
| 4 | **Evidence reporter**, evidence bundles, redaction | `src/reporter/*`, `src/evidence/*` |
| 5 | **Rule engine** + **AI analyzer** + **guardrail** | `src/rules/*`, `src/ai/*` |
| 6 | **Flaky detection**, **run verdict**, **accuracy eval**, **HTML report**, **CLI** | `src/flaky/*`, `src/verdict/*`, `src/eval/*`, `src/report/*`, `src/cli.ts` |
| 7 | **Unit tests**, **CI workflow**, **README**, this guide | `unit-tests/*`, `.github/workflows/testsherlock.yml`, `README.md` |
| 8 | **Free AI provider (Groq)** next to Claude; pick one with `TESTSHERLOCK_PROVIDER` | `src/ai/groq.ts`, `src/ai/claude.ts`, `src/ai/providers.ts`, `src/ai/model-caller.ts` |
| 9 | **Second free AI provider (Gemini)**, for when Groq sign-up doesn't work; the provider is picked from whichever key is in `.env` | `src/ai/gemini.ts`, `src/config.ts`, `unit-tests/gemini.test.ts` |
| 10 | **Live sample report on GitHub Pages**: `npm run publish-report` saves the last report as one page with the screenshots inside | `src/cli.ts` (publish), `src/report/html-report.ts`, `docs/sample-report/`, `docs/index.html` |

Extra things done while building:
* Installed `typescript` (dev) so `npm run typecheck` can check all the code.
* Deleted the sample `tests/example.spec.ts` (it tested playwright.dev, not our app).
* Replaced the default `.github/workflows/playwright.yml` with `testsherlock.yml`.
* Added `.env`, `testsherlock-output/` and `INTERVIEW_NOTES.md` to `.gitignore`.

---

## 3. What is installed and why

| Package | Type | Why we need it |
|---|---|---|
| `@playwright/test` | dev | Runs the UI and API tests |
| `typescript` | dev | Type-checks the code (`npm run typecheck`) |
| `tsx` | dev | Runs `.ts` files directly (demo app, CLI, unit tests) |
| `@types/express`, `@types/node` | dev | Code suggestions and type checks in VS Code |
| `express` | runtime | The DemoMart web server |
| `@anthropic-ai/sdk` | runtime | Talks to Claude (paid option) |
| `zod` | runtime | Defines the JSON shape the AI must answer with, and checks it |
| `dotenv` | runtime | Loads your API key from `.env` |

The free AI options need **no library**: `src/ai/groq.ts` and `src/ai/gemini.ts` call their REST APIs with Node's built-in `fetch`.

Browsers: Playwright's Chromium (installed by `npm init playwright`). Only Chromium is used for UI tests.

---

## 4. Where is what? (file map)

```text
testSherlock/
├── demo-app/                     ← THE APP WE TEST
│   ├── server.ts                 API + pages. Look for `has(res, 'FAULT_NAME')` to see each fake bug.
│   ├── faults.ts                 List of all fake bugs (fault catalogue)
│   ├── data.ts                   Test user (qa.tester / Secret123!) + 5 products
│   └── public/
│       ├── index.html            Login page
│       ├── shop.html             Shop page (products, cart, Place order)
│       ├── app.js                Browser JavaScript for both pages
│       └── styles.css            Looks only
├── faults/demo-profile.json      Which test gets which fake bug + the CORRECT answer
├── tests/                        ← THE PLAYWRIGHT TESTS
│   ├── fixtures.ts               Evidence recorder (import `test` from here, not from Playwright)
│   ├── test-data.ts              QA user + helpers: loginViaUi, addToCart, authHeader
│   ├── ui/login.spec.ts          3 UI tests
│   ├── ui/shop.spec.ts           4 UI tests
│   ├── ui/checkout.spec.ts       3 UI tests
│   ├── api/auth.api.spec.ts      3 API tests
│   ├── api/products.api.spec.ts  4 API tests
│   └── api/orders.api.spec.ts    3 API tests
├── src/                          ← TESTSHERLOCK ITSELF
│   ├── types.ts                  All data shapes (start here to understand the data)
│   ├── config.ts                 Settings (.env values, limits, output folder)
│   ├── reporter/evidence-reporter.ts   Custom Playwright reporter → run.json + history.json
│   ├── evidence/build-bundle.ts  Turns raw data into numbered evidence E1..En
│   ├── evidence/redact.ts        Removes passwords/tokens; strips colour codes
│   ├── rules/rules.ts            Rules R1–R8 + rules-only verdict
│   ├── ai/prompt.ts              What we tell the AI
│   ├── ai/schema.ts              JSON shape the AI must reply with
│   ├── ai/model-caller.ts        The common "plug" every AI provider fits into
│   ├── ai/providers.ts           Picks Groq, Gemini or Claude from .env
│   ├── ai/groq.ts                FREE provider: Groq API (fetch, strict JSON schema, rate-limit pacing)
│   ├── ai/gemini.ts              FREE provider: Gemini API (fetch, JSON schema, waits on 429 using retryDelay)
│   ├── ai/claude.ts              Paid provider: Claude API (Anthropic SDK)
│   ├── ai/analyzer.ts            One AI call per failed test, retries, falls back to rules
│   ├── ai/guardrail.ts           Anti-hallucination checks
│   ├── flaky/history.ts          Run history + flaky labels
│   ├── verdict/release-verdict.ts  GO / NO-GO / INCONCLUSIVE rules
│   ├── eval/score.ts             Accuracy vs the correct answers
│   ├── report/html-report.ts     Builds report.html
│   └── cli.ts                    `npm run demo / triage / eval / report`
├── unit-tests/                   Fast tests of the logic (no browser, no API key)
├── testsherlock-output/          (created when you run; NOT on GitHub)
│   ├── run.json                  Evidence from the last run
│   ├── history.json              Last 20 runs (for flaky detection)
│   ├── triage-report.json        Full triage result (machine-readable)
│   └── report.html               The report you open in the browser
├── playwright.config.ts          Retries, timeouts, reporters, projects, starts the demo app
├── tsconfig.json                 TypeScript settings
├── .env.example                  Template for your .env (API key)
├── .github/workflows/testsherlock.yml   GitHub Actions CI
├── README.md                     Project front page on GitHub
├── docs/PROJECT_GUIDE.md         This file
├── docs/sample-report/index.html The published sample report (GitHub Pages)
└── docs/index.html               Pages start page → forwards to sample-report/
```

---

## 5. How one run flows (follow the code)

```text
npm run demo
  │
  ├─ src/cli.ts → demo()  sets FAULT_PROFILE=demo and runs `npx playwright test`
  │
  ├─ playwright.config.ts → webServer starts demo-app/server.ts on port 3210
  │
  ├─ For each test:
  │    tests/fixtures.ts → faultHeaders   looks up the test title in faults/demo-profile.json
  │                                       and sends header  x-demo-fault: <FAULT>
  │    demo-app/server.ts                 sees the header and misbehaves on purpose
  │    tests/fixtures.ts → page / api     records network, API calls, console, page errors
  │    test fails → fixture adds ARIA snapshot and attaches the evidence JSON
  │    Playwright retries once (retries: 1)
  │
  ├─ src/reporter/evidence-reporter.ts → onEnd()
  │    builds evidence bundles (src/evidence/build-bundle.ts)
  │    writes testsherlock-output/run.json, appends history.json
  │
  └─ src/cli.ts → triage()
       for each failed test (src/ai/analyzer.ts → analyzeAll):
          src/rules/rules.ts     runRules()      → signals (hard / strong / weak)
          src/ai/prompt.ts       buildUserMessage()
          AI (if a key is set)   src/ai/providers.ts → groq.ts / gemini.ts (free) or claude.ts (paid)
                                 structured JSON answer (src/ai/schema.ts)
          src/ai/guardrail.ts    applyGuardrail()  → final verdict
          (no key / AI error → rulesOnlyVerdict())
       src/flaky/history.ts       computeFlakyStats()
       src/verdict/release-verdict.ts  decideRelease()
       src/eval/score.ts          scoreRun()
       src/report/html-report.ts  renderHtmlReport() → report.html
```

### The 8 rules (src/rules/rules.ts)

| Rule | Looks for | Suggests | Strength |
|---|---|---|---|
| R1 | Test passed on retry | FLAKY | hard (always wins) |
| R2 | 502/503/504 or "ECONNREFUSED / unreachable" | ENVIRONMENT_ISSUE | strong |
| R3 | HTTP 500 | REAL_DEFECT | strong |
| R4 | 401/404/409/422 with "not found / out of stock" | TEST_DATA_ISSUE | strong |
| R5 | Uncaught JavaScript error in the page | REAL_DEFECT | strong |
| R6 | "waiting for locator…" timeout | AUTOMATION_ISSUE | weak |
| R7 | Assertion mismatch while all calls returned 2xx | REAL_DEFECT | weak |
| R8 | Requests slow (>3 s) or never finished | ENVIRONMENT_ISSUE | weak |

When rules disagree: stronger wins; on a tie the order is FLAKY → ENVIRONMENT → TEST_DATA → REAL_DEFECT → AUTOMATION (rule out the environment first, like a QA engineer would).

### The guardrail (src/ai/guardrail.ts)

1. Evidence IDs the AI cites must exist. Fake IDs are removed and confidence is lowered.
2. No valid evidence cited → answer becomes **UNKNOWN**.
3. A **hard** rule (e.g. passed on retry) always wins over the AI.
4. Severity only for real defects.

### The run verdict (src/verdict/release-verdict.ts)

* **NO-GO**: any REAL_DEFECT with severity High or Critical
* **INCONCLUSIVE**: otherwise, if any ENVIRONMENT_ISSUE or UNKNOWN
* **GO**: otherwise (flaky / automation / test-data issues are listed as warnings)

---

## 6. How to run everything

Open VS Code → **Terminal → New Terminal** (you're in `C:\playwright javascript\testSherlock`).

| Command | What you'll see |
|---|---|
| `npm test` | 20 tests run, **20 passed**. Last line: "TestSherlock: collected evidence for 0 failed/flaky test(s)". |
| `npm run demo` | Tests run with fake bugs. You'll see ~14 failed and 2 flaky (expected!). Then the triage table, the **NO-GO** verdict and the accuracy line. |
| `npm run report` | Opens `report.html` in your browser. |
| `npm run publish-report` | Copies the last report to `docs/sample-report/index.html` (screenshots inside the page) so it can go online. |
| `npm run eval` | Table of expected vs final vs rules-only answers, with ✔/✘. |
| `npm run triage` | Re-analyses the last run without re-running tests. |
| `npm run app` | Starts DemoMart. Open http://localhost:3210, log in with `qa.tester` / `Secret123!`. Press Ctrl+C to stop. |
| `npm run unit` | 47 unit tests for the logic (incl. fake Groq and Gemini servers), all passing. |
| `npm run typecheck` | No output = no type errors. |
| `npx playwright test --ui` | Playwright's UI mode: click tests to run and watch them. |
| `npx playwright show-report` | Playwright's own HTML report (screenshots, traces). |
| `npx playwright show-trace "<path to trace.zip>"` | Step-by-step replay of a failed test (paths are in the TestSherlock report). |

### Turn on the AI: Option A, Groq (FREE, recommended)

1. Open **console.groq.com** and sign up (Google sign-in with your Gmail works). **No credit card needed.**
2. Left menu → **API Keys** → **Create API Key** → name it `testsherlock` → **Submit**.
3. **Copy the key now** (starts with `gsk_`). It's shown only once.
4. In the VS Code terminal (project folder): `cp .env.example .env`
5. Open `.env`, paste the key after `GROQ_API_KEY=` (no quotes, no spaces). Leave `TESTSHERLOCK_PROVIDER=` empty (or write `groq`). Save (Ctrl+S).
6. `git status` → `.env` must **not** be listed (it's in `.gitignore`).
7. Run `npm run demo`. The header says **"AI: on (groq · openai/gpt-oss-120b, effort low)"**.
   The free tier allows about 8K tokens per minute, so TestSherlock analyses one test at a time and sometimes prints
   "⏳ Groq free tier: pausing …s". **That's normal**; the whole triage takes a few minutes.
8. Run `npm run eval` and note the **real** accuracy numbers for your resume.

Free-tier limits (from Groq's docs, may change): about 30 requests/minute, 1,000 requests/day, 8K tokens/minute and
200K tokens/day for `openai/gpt-oss-120b`. One demo triage uses roughly 16 requests and ~40–60K tokens, so you can do
a few full runs per day. If the daily limit is reached, TestSherlock says so and finishes with the rule engine.

If the Groq sign-in keeps sending you back to the home page (it happened while building this project, and the
laptop, network and cookies were all fine), use Option B, Gemini.

### Turn on the AI: Option B, Gemini (FREE tier)

1. Open **aistudio.google.com** and sign in with your Google account (the same personal Gmail). Accept the terms if asked.
   Google's terms say you must be 18+.
2. Open **API Keys** (aistudio.google.com/api-keys) → **Create API key**. If it asks for a project, let it create a default one.
3. **Copy the key.**
4. In the VS Code terminal (project folder): `cp .env.example .env` (skip if `.env` already exists).
5. Open `.env`, paste the key after `GEMINI_API_KEY=` (no quotes, no spaces). Leave `TESTSHERLOCK_PROVIDER=` empty
   (or write `gemini`). Save (Ctrl+S).
6. `git status` → `.env` must **not** be listed.
7. Run `npm run demo`. The header says **"AI: on (gemini · gemini-3.5-flash-lite, effort low)"**.
   TestSherlock analyses one test at a time with a short gap between calls; if Google says "too many requests" it prints
   "⏳ Gemini free-tier limit reached; waiting …s" and continues. **That's normal.**
8. Run `npm run eval` and note the **real** accuracy numbers.

Good to know:
* Free-tier limits are per Google Cloud project and change over time; see them at **aistudio.google.com/rate-limit**.
  If the daily quota is used up, TestSherlock says so and finishes with the rule engine.
* Want a stronger free model? Add `TESTSHERLOCK_MODEL=gemini-3.8-flash` to `.env` and compare with `npm run eval`.
* On the free tier Google may use what you send to improve its products. TestSherlock only sends evidence from the
  DemoMart demo app (fake data, secrets redacted), so that's fine here. Never point it at confidential work projects
  on a free tier.

### Turn on the AI: Option C, Claude (paid)

1. Get an API key from **platform.claude.com → API Keys** (needs an Anthropic account with credits).
2. In `.env` set `TESTSHERLOCK_PROVIDER=claude` and paste the key after `ANTHROPIC_API_KEY=`.
3. Run `npm run demo`. The header says **"AI: on (claude · claude-opus-5-5, …)"**.

**Never** paste a key into chat, code, README or any file other than `.env`. `.env` is in `.gitignore`, so Git ignores it.

To use the AI in GitHub Actions: repo → **Settings → Secrets and variables → Actions → New repository secret**,
name `GROQ_API_KEY` (or `GEMINI_API_KEY` / `ANTHROPIC_API_KEY`), paste the key. Then **Actions → TestSherlock CI → Run workflow**.

---

### Put the report online (GitHub Pages, free)

TestSherlock itself isn't "deployed": it's a tool, like Playwright, and runs wherever the tests run (your laptop and
GitHub Actions). What goes online is a **sample report**, so anyone can see the result with one click.

1. `npm run demo` (with an AI key), then `npm run publish-report`. This writes `docs/sample-report/index.html`.
   Only demo data is in it; the command's output says the size and which AI was used.
2. `git add docs` → `git commit -m "Update sample report"` → `git push`.
3. **One time only:** GitHub repo → **Settings → Pages** → *Build and deployment* → Source: **Deploy from a branch** →
   Branch: **main**, folder: **/docs** → **Save**.
4. After 1–2 minutes the report is at **https://chatapmayuri183-oss.github.io/testSherlock/**
   (`docs/index.html` forwards visitors to `sample-report/`). Every later push updates it.

---

## 7. Check it yourself (good for understanding)

1. **See a fake bug:** open `demo-app/server.ts`, search for `WRONG_TOTAL`. That line adds 10% to the total.
2. **See which test gets it:** open `faults/demo-profile.json` and find `"order total matches the cart total"`.
3. **Run just that test with the fault:**
   Git Bash: `FAULT_PROFILE=demo npx playwright test -g "order total matches"`
   PowerShell: `$env:FAULT_PROFILE="demo"; npx playwright test -g "order total matches"; Remove-Item Env:FAULT_PROFILE`
4. **Look at the evidence:** open `testsherlock-output/run.json` and find that test's `evidence` list (E1, E2…).
5. **Triage it:** `npm run triage`, then `npm run report`.
6. **Break a rule on purpose:** in `src/rules/rules.ts` change `[502, 503, 504]` to `[502, 504]`, run `npm run unit`, and watch a test fail. Undo the change afterwards.
7. **See the redaction:** in `run.json`, every `password` shows `[REDACTED]`.

---

## 8. How to extend it

**Add a new test:** create a file in `tests/ui` or `tests/api`, and import `{ test, expect }` from `../fixtures` (so evidence is recorded).

**Add a new fake bug:**
1. Add its name in `demo-app/faults.ts`.
2. Make `demo-app/server.ts` misbehave when `has(res, 'YOUR_FAULT')`.
3. Map a test to it in `faults/demo-profile.json` with the `expected` category.
4. `npm run demo` → `npm run eval`.

**Add a new rule:** add a function to `RULES` in `src/rules/rules.ts` and a unit test in `unit-tests/rules.test.ts`.

---

## 9. Troubleshooting

| Problem | Fix |
|---|---|
| `Port 3210 is already in use` | Another DemoMart is running (maybe `npm run app`). Stop it with Ctrl+C, or close that terminal. |
| `browserType.launch: Executable doesn't exist` | Run `npx playwright install chromium`. |
| `AI: off. No AI key in .env` | Create `.env` from `.env.example` and add a free Groq or Gemini key. |
| `AI: off. No GROQ_API_KEY found` / `No GEMINI_API_KEY found` | `TESTSHERLOCK_PROVIDER` names a provider whose key is empty. Add that key, or empty `TESTSHERLOCK_PROVIDER=` so the key you have is used. |
| `AI: off. No ANTHROPIC_API_KEY found` | You chose `TESTSHERLOCK_PROVIDER=claude`; add the Claude key, or empty that setting. |
| `⏳ Groq free tier: pausing …s` | Normal. The free tier has a per-minute token limit; TestSherlock waits and continues. |
| `AI stopped (Groq free-tier daily limit reached)` | The daily free quota is used up. Try again tomorrow; the rest of this run used the rule engine. |
| `AI unavailable (invalid Groq API key)` | The key in `.env` is wrong. Create a new one at console.groq.com. |
| Groq sign-in sends you back to the home page | A problem on Groq's side, not your laptop. Use Gemini (Option B) instead. |
| `⏳ Gemini free-tier limit reached; waiting …s` | Normal. TestSherlock waits as long as Google asks and continues. |
| `AI stopped (Gemini free-tier daily quota used up…)` | Try again after midnight Pacific time (about 1:30 pm in India); this run used the rule engine. |
| `AI stopped (… has no free-tier quota for this key…)` | That model isn't free for your key. Remove `TESTSHERLOCK_MODEL` from `.env` to use `gemini-3.5-flash-lite`. |
| `AI unavailable (invalid Gemini API key)` | The key in `.env` is wrong or was deleted. Create a new one at aistudio.google.com/api-keys. |
| `Gemini API key not allowed: …` | Open aistudio.google.com: the project may need verification before the free tier works. |
| `AI unavailable (invalid API key)` in the report | The key in `.env` is wrong or expired. |
| `running scripts is disabled on this system` (PowerShell) | Use the Git Bash terminal in VS Code, or ask for help changing the PowerShell execution policy. |
| `npm run demo` shows failures | That's expected; the demo injects bugs on purpose. Use `npm test` for a green run. |
| Report images don't show | Keep `test-results/` next to `testsherlock-output/` (the report links to the screenshots there). |

---

## 10. What's next

1. ✅ **Pushed to GitHub:** https://github.com/chatapmayuri183-oss/testSherlock
   (done with `git remote add origin https://github.com/chatapmayuri183-oss/testSherlock.git` and `git push -u origin main`).
   From now on, after you change something: `git add .` → `git commit -m "what you changed"` → `git push`.
2. **Add your API key** and record the real accuracy numbers (`npm run eval`).
3. **Add the GitHub secret** so CI runs with AI.
4. **Deploy DemoMart** (e.g. Vercel) so people can click through the demo app. `demo-app/server.ts` already exports the Express `app`, which makes that easier.
5. Pick items from the README roadmap (trace parsing, Jira drafts, failure grouping…).
