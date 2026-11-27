// ─────────────────────────────────────────────────────────────────────────────
// src/types.ts
// Shared TypeScript types used across TestSherlock.
// If you want to know "what does this data look like?", start here.
// ─────────────────────────────────────────────────────────────────────────────

// The 6 answers TestSherlock can give for a failed test.
export const CATEGORIES = [
  'REAL_DEFECT', // the application is broken (a bug to log in Jira)
  'AUTOMATION_ISSUE', // the test script is wrong or outdated (fix the test)
  'TEST_DATA_ISSUE', // the data the test depends on is missing or wrong
  'ENVIRONMENT_ISSUE', // a server, database or network the app depends on is down
  'FLAKY', // the test fails sometimes and passes sometimes
  'UNKNOWN', // not enough evidence to decide (a human must look)
] as const;
export type Category = (typeof CATEGORIES)[number];

// Name of the Playwright attachment the fixture uses to hand evidence to the reporter.
export const EVIDENCE_ATTACHMENT = 'testsherlock-evidence';

export type Confidence = 'high' | 'medium' | 'low';
export type Severity = 'Critical' | 'High' | 'Medium' | 'Low' | 'None';

// ── 1. What the test fixture records while a test runs (tests/fixtures.ts) ──

export interface NetworkEntry {
  method: string;
  path: string; // URL path only, e.g. /api/products
  resourceType: string; // document | fetch | xhr
  status: number | null; // null = no response (failed or still pending)
  durationMs: number;
  startedAtMs: number; // ms since the test started (for the timeline)
  requestBody?: string;
  responseBody?: string; // only for /api/ calls, truncated + redacted
  failure?: string; // e.g. net::ERR_CONNECTION_REFUSED
  pending?: boolean; // true = request never finished before the test ended
}

export interface ApiCallEntry {
  method: string;
  path: string;
  status: number | null; // null = request threw (timeout, connection refused…)
  durationMs: number;
  startedAtMs: number;
  requestBody?: string;
  responseBody?: string;
  error?: string;
}

export interface EvidenceLog {
  network: NetworkEntry[]; // requests made by the browser page (UI tests)
  api: ApiCallEntry[]; // requests made directly by API tests
  console: { type: string; text: string }[]; // browser console errors/warnings
  pageErrors: { message: string; stack?: string }[]; // uncaught JavaScript errors
  pageSnapshot?: string; // ARIA snapshot = text version of what was on screen
  pageUrl?: string;
}

// ── 2. What the reporter builds for each failed test (src/reporter) ──

export type EvidenceKind =
  | 'error' // the Playwright error message
  | 'test-code' // the line of test code that failed
  | 'api-call' // a call made by an API test
  | 'network' // a request made by the browser
  | 'network-failure' // a request that got no response
  | 'pending-request' // a request still waiting when the test ended
  | 'page-error' // uncaught JavaScript error in the browser
  | 'console' // console.error / console.warn in the browser
  | 'page-snapshot' // what was visible on the page when it failed
  | 'retry'; // what happened when Playwright retried the test

// One piece of evidence. Every item gets an ID (E1, E2…) so the AI can cite it.
export interface EvidenceItem {
  id: string;
  kind: EvidenceKind;
  summary: string; // one-line human readable summary
  detail?: string; // longer text (error message, body, snapshot…)
  // Structured fields the rule engine reads:
  method?: string;
  path?: string;
  status?: number | null;
  durationMs?: number;
  body?: string;
  failure?: string;
}

export type TestOutcome = 'passed' | 'failed' | 'flaky' | 'skipped';

export interface EvidenceBundle {
  testKey: string; // unique id: project + file + title
  title: string;
  file: string;
  line: number;
  project: string; // "ui" or "api"
  testType: 'ui' | 'api';
  outcome: TestOutcome; // failed = failed on every attempt, flaky = passed on retry
  attempts: number;
  evidence: EvidenceItem[];
  artifacts: { screenshot?: string; trace?: string };
}

export interface TestRecord {
  testKey: string;
  title: string;
  file: string;
  project: string;
  outcome: TestOutcome;
  attempts: number;
  durationMs: number;
}

// The file written by the reporter after every Playwright run.
export interface RunFile {
  runId: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  profile: string; // "none" = healthy run, "demo" = fault-injected run
  totals: { total: number; passed: number; failed: number; flaky: number; skipped: number };
  tests: TestRecord[];
  bundles: EvidenceBundle[]; // only failed + flaky tests
}

// ── 3. What the rule engine produces (src/rules) ──

export type SignalStrength = 'hard' | 'strong' | 'weak';

export interface RuleSignal {
  ruleId: string;
  category: Category;
  strength: SignalStrength; // hard = always true, strong = very likely, weak = a hint
  reason: string;
  evidenceIds: string[];
}

// ── 4. The final answer for one failed test (rules + AI + guardrail) ──

export type VerdictSource = 'rules' | 'ai' | 'ai+rule';

export interface FinalVerdict {
  testKey: string;
  title: string;
  project: string;
  outcome: TestOutcome;
  classification: Category;
  confidence: Confidence;
  severity: Severity;
  evidenceIds: string[];
  rootCause: string;
  recommendedAction: string;
  flakyCause: string | null;
  secondaryObservations: string[];
  source: VerdictSource; // who decided: rules only, AI, or AI overruled by a hard rule
  needsReview: boolean; // true = a human should double-check
  guardrailNotes: string[]; // why the guardrail changed or flagged the AI answer
  signals: RuleSignal[];
  rulesOnlyClassification: Category; // what rules alone would have said (for the eval)
}

// ── 5. Run-level outputs ──

export type FlakyLabel = 'STABLE' | 'POTENTIALLY_FLAKY' | 'HIGHLY_FLAKY';

export interface FlakyStat {
  testKey: string;
  title: string;
  runsSeen: number;
  history: TestOutcome[]; // oldest → newest
  label: FlakyLabel;
  inconsistency: number; // 0..1
}

export type ReleaseDecision = 'GO' | 'NO-GO' | 'INCONCLUSIVE';

export interface ReleaseVerdict {
  decision: ReleaseDecision;
  reasons: string[];
  warnings: string[];
}

export interface EvalRow {
  title: string;
  faults: string[];
  expected: Category;
  final: Category | 'NOT_FAILED';
  rulesOnly: Category | 'NOT_FAILED';
  finalCorrect: boolean;
  rulesOnlyCorrect: boolean;
}

export interface EvalResult {
  profile: string;
  labelled: number; // tests with an injected fault
  triggered: number; // of those, how many actually failed / were flaky
  finalCorrect: number;
  rulesOnlyCorrect: number;
  finalAccuracy: number; // 0..1, over triggered tests
  rulesOnlyAccuracy: number;
  rows: EvalRow[];
}

export interface TriageReport {
  generatedAt: string;
  run: Omit<RunFile, 'bundles' | 'tests'> & { tests: TestRecord[] };
  ai: { enabled: boolean; provider: string | null; model: string | null; note: string };
  bundles: EvidenceBundle[];
  verdicts: FinalVerdict[];
  release: ReleaseVerdict;
  flaky: FlakyStat[];
  eval: EvalResult | null;
}
