# 🔍 TestSherlock

[![TestSherlock CI](https://github.com/chatapmayuri183-oss/testSherlock/actions/workflows/testsherlock.yml/badge.svg)](https://github.com/chatapmayuri183-oss/testSherlock/actions/workflows/testsherlock.yml)

**Evidence-based AI failure triage for Playwright UI and API tests.**

When a test run goes red, someone has to open every failure and work out whether the cause is the **app**, the **test script**, the **test data**, the **environment**, or just a **flaky** test. TestSherlock does that first pass automatically. It captures evidence while the tests run, applies fixed rules, asks an AI model (**free Groq or Gemini**, or Claude) only for the judgement calls, **rejects any AI conclusion that isn't backed by captured evidence**, and gives the whole run a **GO / NO-GO / INCONCLUSIVE** verdict.

**▶ [Open the live sample report](https://chatapmayuri183-oss.github.io/testSherlock/)**: a real demo run triaged by Gemini (16/16 correct), nothing to install.

![TestSherlock report](docs/images/report-overview.png)

---

## Why I built it

After a regression run, a red test tells you almost nothing on its own. Before logging a bug you open the trace, check the network calls, read the console, and decide what kind of failure it is. That triage is often slower than the fix. TestSherlock automates the evidence-gathering and the first decision, and it shows its working so a QA engineer can verify it in seconds.

## What it does

| Capability | How |
|---|---|
| **Captures evidence** for every failed test | Custom Playwright fixtures record API calls, browser network traffic, console errors, uncaught JS errors and an ARIA snapshot of the page. A custom reporter numbers each piece of evidence (E1, E2…). |
| **Classifies the failure** | `REAL_DEFECT` · `AUTOMATION_ISSUE` · `TEST_DATA_ISSUE` · `ENVIRONMENT_ISSUE` · `FLAKY` · `UNKNOWN` |
| **Rules first, AI second** | 8 rules (`src/rules/rules.ts`) handle the clear cases. The AI gets the evidence plus the rule signals and must reply in a strict JSON schema. |
| **Pluggable AI provider** | **Groq** (free tier, open-source `openai/gpt-oss-120b`), **Gemini** (free tier, `gemini-3.5-flash-lite`) or **Claude** (paid). Same prompt, schema and guardrail for all three; switch with one `.env` setting. |
| **Anti-hallucination guardrail** | Every evidence ID the AI cites must exist. No valid citation means `UNKNOWN`. Facts like "passed on retry" always win over the AI. |
| **Detects flaky tests** | From retries within a run, and from pass/fail history across runs (`history.json`). |
| **Release verdict** | Fixed rules: High/Critical defect → NO-GO; environment/unknown failures → INCONCLUSIVE; otherwise GO with warnings. |
| **Measures its own accuracy** | A demo app with **injected faults** gives a known correct answer for each failure. `npm run eval` scores rules-only vs rules + AI. |
| **Works without AI** | No API key? Everything still runs in rules-only mode. |
| **Redacts secrets** | Passwords, tokens and cookies are removed before evidence is stored or sent to the AI. |

## How it works

```mermaid
flowchart LR
  T["Playwright tests<br/>(UI + API)"] -->|fixtures record evidence| R["Evidence reporter"]
  R --> RUN[("run.json<br/>evidence bundles E1…En")]
  R --> H[("history.json")]
  RUN --> RULES["Rule engine<br/>R1–R8 signals"]
  RULES --> AI["AI model<br/>Groq / Gemini (free) or Claude<br/>structured JSON"]
  AI --> G["Guardrail<br/>cited IDs exist? hard rules?"]
  RULES -->|no API key / AI error| RO["Rules-only verdict"]
  G --> V["Verdict per failed test"]
  RO --> V
  V --> REL["Run verdict<br/>GO · NO-GO · INCONCLUSIVE"]
  V --> EV["Accuracy vs injected faults"]
  H --> FL["Flaky stats"]
  REL --> OUT["report.html + triage-report.json"]
  EV --> OUT
  FL --> OUT
```

1. **Collect** (`npm test` / `npm run demo`): Playwright runs the tests. `tests/fixtures.ts` records evidence; `src/reporter/evidence-reporter.ts` writes `run.json`. No AI is involved, so this step is free and repeatable.
2. **Analyse** (`npm run triage`): for each failed test: rules → AI → guardrail. Then flaky stats, the run verdict, the accuracy check and the HTML report.

Collecting and analysing are separate steps on purpose: you can re-run the analysis (for example after changing the prompt) without re-running the tests.

### Example: the guardrail and the red herring

In the demo, `user can place an order` fails because the **Place order** button was renamed to **Confirm purchase**. At the same moment an unrelated analytics call returns **HTTP 500**.

* **Rule engine alone:** sees the 500 and says `REAL_DEFECT`. ❌
* **Rules + AI:** the model reads the ARIA snapshot (E7: `button "Confirm purchase"`), sees the test failed while locating the button, and should answer `AUTOMATION_ISSUE`, listing the analytics 500 under *also noticed*. It has to cite real evidence (E1/E7) to be accepted. `npm run eval` shows whether it actually did.
* **Actual Gemini answer:** `AUTOMATION_ISSUE`, citing E1, E2 and E7: *"The test attempted to click a button with the name 'Place order', but the actual button label in the UI is 'Confirm purchase'."* The analytics 500 was listed as unrelated. ✅

![Failure card](docs/images/report-failure-card.png)

## Failure categories

| Category | Meaning | Typical next step |
|---|---|---|
| `REAL_DEFECT` | The application is wrong (crash, wrong calculation, broken contract) | Log a bug |
| `AUTOMATION_ISSUE` | The app works; the test is outdated (locator, expectation, wait) | Fix the test |
| `TEST_DATA_ISSUE` | Data the test needs is missing or in the wrong state | Re-seed the data |
| `ENVIRONMENT_ISSUE` | A dependency is down (service, DB, network) | Fix the environment, re-run |
| `FLAKY` | Failed, then passed on retry with no change | Stabilise the test |
| `UNKNOWN` | Not enough evidence | Human investigates |

## The demo app and injected faults

`demo-app/` is **DemoMart**, a small shop (login, product list, cart, checkout and a REST API) written for this project. All data is fake. A request header switches a fault on (`demo-app/faults.ts`); `faults/demo-profile.json` maps each test to its fault and the **expected** category.

| Fault | What the app does | Expected category |
|---|---|---|
| `LOGIN_500` | `POST /api/login` crashes with HTTP 500 | REAL_DEFECT |
| `WRONG_TOTAL` | Order total is 10% higher than the items | REAL_DEFECT |
| `PRODUCTS_CONTRACT_CHANGED` | `GET /api/products` returns `{ items: [...] }` and the page crashes | REAL_DEFECT |
| `BUTTON_RENAMED` (+ `ANALYTICS_DOWN`) | "Place order" becomes "Confirm purchase" (an analytics 500 acts as a red herring) | AUTOMATION_ISSUE |
| `USER_MISSING` | The seeded QA user no longer exists | TEST_DATA_ISSUE |
| `OUT_OF_STOCK` | The USB-C Hub has 0 stock → HTTP 409 | TEST_DATA_ISSUE |
| `INVENTORY_DOWN` | Inventory service unreachable → HTTP 503 | ENVIRONMENT_ISSUE |
| `DB_CONNECTION_LOST` | HTTP 500 caused by `ECONNREFUSED` to the orders DB | ENVIRONMENT_ISSUE |
| `FLAKY_LATENCY` | Slow on the first attempt only | FLAKY |

With no fault header the app is healthy and **all 20 tests pass**.

## Quick start

**Prerequisites:** Node.js 20+ and Git.

```bash
git clone https://github.com/chatapmayuri183-oss/testSherlock.git
cd testSherlock
npm install
npx playwright install chromium
```

```bash
npm test          # healthy run: 20 tests, all green
npm run demo      # faults injected → tests fail → TestSherlock triages them
npm run report    # open testsherlock-output/report.html
```

**Turn on the AI (free):** copy `.env.example` to `.env` and add **one** free key: `GROQ_API_KEY` from [console.groq.com](https://console.groq.com) or `GEMINI_API_KEY` from [aistudio.google.com](https://aistudio.google.com) (no credit card for either). TestSherlock uses whichever key it finds; `TESTSHERLOCK_PROVIDER=groq|gemini|claude` picks one explicitly. Without a key it runs in rules-only mode.

| Provider | Cost | Default model | Notes |
|---|---|---|---|
| `groq` | Free tier | `openai/gpt-oss-120b` | Strict JSON-schema output. The free tier allows ~8K tokens/minute, so TestSherlock analyses one test at a time and pauses when needed (a demo triage takes a few minutes). |
| `gemini` | Free tier | `gemini-3.5-flash-lite` | JSON-schema output (`responseJsonSchema`). One test at a time with a short gap between calls; waits on HTTP 429 using Google's `retryDelay`. Free-tier prompts may be used by Google to improve its products, so only demo data is sent. |
| `claude` | Paid | `claude-opus-5-5` | Structured output via the Anthropic SDK; analyses 3 tests in parallel. |

## Commands

| Command | What it does |
|---|---|
| `npm test` | Run the Playwright suite against the healthy demo app |
| `npm run demo` | Run the suite with faults injected, then triage |
| `npm run triage` | Analyse the most recent run (`testsherlock-output/run.json`) |
| `npm run eval` | Per-test accuracy table: expected vs final vs rules-only |
| `npm run report` | Open the HTML report |
| `npm run publish-report` | Save the last report as one self-contained page in `docs/sample-report/` (screenshots embedded) for GitHub Pages |
| `npm run app` | Start DemoMart at http://localhost:3210 |
| `npm run unit` | Unit tests for rules, guardrail, redaction, flaky detection and verdict |
| `npm run typecheck` | TypeScript type-check |
| `npm run check` | Type-check + unit tests |

Add `-- --strict` to `triage`/`demo` to exit with code 1 on a NO-GO verdict (useful as a CI gate).

## Results

Measured on the demo profile (16 labelled failures):

| Mode | Correct |
|---|---|
| Rule engine alone | 15 / 16 (94%): misses the red-herring case |
| Rules + AI (Gemini `gemini-3.5-flash-lite`, free tier) | **16 / 16 (100%)**: fixes the red-herring case by citing the ARIA snapshot; same answers in 2 of 2 runs |

Measured on 2026-11-27 with `npm run demo` + `npm run eval`. 16 cases is a small sample, so treat it as a sanity check rather than a benchmark. Other providers or models can be compared with the same two commands.

## Project structure

```text
testSherlock/
├── demo-app/                  DemoMart demo shop (Express) + fault injection
│   ├── server.ts              REST API + pages; reads the x-demo-fault header
│   ├── faults.ts              fault catalogue
│   ├── data.ts                seed data (user + products)
│   └── public/                login page, shop page, frontend JS, CSS
├── faults/demo-profile.json   test → injected fault(s) → expected category
├── tests/
│   ├── fixtures.ts            evidence capture (network, API, console, page errors, snapshot)
│   ├── test-data.ts           test user + helpers
│   ├── ui/                    login, shop, checkout (Chromium)
│   └── api/                   auth, products, orders (no browser)
├── src/
│   ├── reporter/              custom Playwright reporter → run.json
│   ├── evidence/              evidence bundles + redaction
│   ├── rules/                 rule engine R1–R8
│   ├── ai/                    prompt, JSON schema, providers (groq.ts, gemini.ts, claude.ts), analyzer, guardrail
│   ├── flaky/                 run history + flakiness labels
│   ├── verdict/               GO / NO-GO / INCONCLUSIVE
│   ├── eval/                  accuracy vs injected faults
│   ├── report/                HTML report
│   ├── cli.ts                 demo / triage / eval / report commands
│   ├── config.ts              settings from .env
│   └── types.ts               shared types
├── unit-tests/                node:test unit tests (fake model, no API key needed)
├── docs/PROJECT_GUIDE.md      step-by-step guide to how the project was built and how to run it
├── docs/sample-report/        published sample report (GitHub Pages serves docs/)
├── .github/workflows/         CI: type-check, unit tests, healthy run, demo + triage
└── playwright.config.ts
```

## Design decisions

* **Rules before AI.** Deterministic rules are cheap, explainable and never hallucinate. The AI is used where judgement is needed (red herrings, "is the test or the app wrong?").
* **Evidence IDs + guardrail.** The model must point at evidence; claims without evidence are rejected. LLM self-reported confidence isn't trusted as a percentage, so accuracy is measured instead.
* **One AI call per failed test.** Small, focused context; one bad answer can't spoil the rest; passed tests never reach the AI.
* **Structured output.** The model replies in a Zod schema enforced by the API (Groq strict JSON schema / Gemini `responseJsonSchema` / Claude structured output) and validated again locally.
* **Pluggable provider.** The analyzer only knows a `ModelCaller` function, so Groq, Gemini, Claude or a fake model in unit tests all plug in the same way, and the eval can compare them.
* **Respects free-tier limits.** The Groq caller paces itself from the rate-limit headers; the Gemini caller spaces its calls and follows Google's `retryDelay`. Both wait on HTTP 429 and fall back to rules if the daily limit is used up.
* **Rule-based release verdict.** A go/no-go decision must be reproducible, so it isn't left to the AI.
* **Fault injection for ground truth.** Without known answers, "91% confident" means nothing. The demo profile makes accuracy measurable.
* **Secrets never leave the machine.** Bodies are redacted before they're saved or sent.

## Tech stack

TypeScript · Playwright Test (UI + APIRequestContext, custom fixtures, custom reporter) · Express (demo app) · Groq API (free tier, `fetch`, strict JSON schema) · Gemini API (free tier, `fetch`, JSON schema) · Claude API via `@anthropic-ai/sdk` (structured outputs) · Zod · dotenv · node:test · GitHub Actions

## Roadmap

* Parse Playwright `trace.zip` for the exact failing step
* Screenshot analysis for UI failures without network evidence
* Group failures that share a root cause into one incident
* Draft Jira bugs for `REAL_DEFECT` results (human-approved)
* OpenAPI contract checks as an extra evidence source
* Accuracy gate in CI so prompt changes can't silently reduce accuracy
* Package the reporter so any Playwright project can use it
* Deploy DemoMart publicly (e.g. Vercel) for a live demo

## License

[MIT](LICENSE): free to use, copy and change, with the copyright notice kept.

---

*TestSherlock and DemoMart are an independent portfolio project. All data is fake.*
