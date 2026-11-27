// ─────────────────────────────────────────────────────────────────────────────
// src/rules/rules.ts
// The rule engine: fixed checks that run BEFORE the AI.
//
// Each rule looks at the evidence and may emit a signal:
//   hard   → certain. The final answer must follow it (e.g. passed on retry = FLAKY).
//   strong → very likely (e.g. HTTP 503 + "ECONNREFUSED" = environment problem).
//   weak   → just a hint (e.g. "element not found" might be an automation issue).
//
// The AI gets these signals as extra input. If the AI is off (no API key),
// `rulesOnlyVerdict` turns the signals into an answer on its own.
// ─────────────────────────────────────────────────────────────────────────────

import type { Category, Confidence, EvidenceBundle, EvidenceItem, FinalVerdict, RuleSignal, Severity } from '../types';

const isHttpItem = (e: EvidenceItem) => e.kind === 'api-call' || e.kind === 'network' || e.kind === 'network-failure' || e.kind === 'pending-request';
const httpItems = (b: EvidenceBundle) => b.evidence.filter(isHttpItem);
const errorText = (b: EvidenceBundle) => b.evidence.filter((e) => e.kind === 'error').map((e) => e.detail ?? e.summary).join('\n');
const ids = (items: EvidenceItem[]) => items.map((e) => e.id);

const INFRA_WORDS = /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|unreachable|unavailable|upstream|connection refused|ERR_CONNECTION|ERR_NAME_NOT_RESOLVED/i;
const DATA_WORDS = /not found|does not exist|no such|out of stock|insufficient stock|expired|already exists|USER_NOT_FOUND|OUT_OF_STOCK/i;
const LOCATOR_TIMEOUT = /waiting for (getBy|locator)|element\(s\) not found|strict mode violation|Timeout \d+ms exceeded/i;
const ASSERTION_MISMATCH = /Expected[^\n]*:[\s\S]*Received[^\n]*:/;

// Each rule is a small function: evidence in → signal (or null) out.
type Rule = (b: EvidenceBundle) => RuleSignal | null;

export const RULES: Record<string, Rule> = {
  // R1: Playwright retried the test and it passed → flaky by definition.
  R1_PASSED_ON_RETRY: (b) => {
    if (b.outcome !== 'flaky') return null;
    const retry = b.evidence.filter((e) => e.kind === 'retry');
    return { ruleId: 'R1_PASSED_ON_RETRY', category: 'FLAKY', strength: 'hard', reason: 'The test failed, then passed on retry with no code change.', evidenceIds: ids(retry) };
  },

  // R2: a dependency is down (503/502/504, connection refused, "unreachable").
  R2_DEPENDENCY_UNAVAILABLE: (b) => {
    const hits = httpItems(b).filter(
      (e) => [502, 503, 504].includes(e.status ?? 0) || INFRA_WORDS.test(e.body ?? '') || INFRA_WORDS.test(e.failure ?? ''),
    );
    if (!hits.length) return null;
    return { ruleId: 'R2_DEPENDENCY_UNAVAILABLE', category: 'ENVIRONMENT_ISSUE', strength: 'strong', reason: 'A backend dependency looks unavailable (gateway error or connection refused).', evidenceIds: ids(hits) };
  },

  // R3: the app's own API returned HTTP 500 → probably a bug in the app.
  R3_SERVER_ERROR: (b) => {
    const hits = httpItems(b).filter((e) => e.status === 500);
    if (!hits.length) return null;
    return { ruleId: 'R3_SERVER_ERROR', category: 'REAL_DEFECT', strength: 'strong', reason: 'An application endpoint returned HTTP 500.', evidenceIds: ids(hits) };
  },

  // R4: a 4xx saying some data is missing → the test data is wrong/missing.
  R4_TEST_DATA_MISSING: (b) => {
    const hits = httpItems(b).filter((e) => [401, 404, 409, 422].includes(e.status ?? 0) && DATA_WORDS.test(e.body ?? ''));
    if (!hits.length) return null;
    return { ruleId: 'R4_TEST_DATA_MISSING', category: 'TEST_DATA_ISSUE', strength: 'strong', reason: 'The API says data the test relies on is missing or unusable.', evidenceIds: ids(hits) };
  },

  // R5: the browser threw an uncaught JavaScript error → the frontend crashed.
  R5_PAGE_CRASHED: (b) => {
    const hits = b.evidence.filter((e) => e.kind === 'page-error');
    if (!hits.length) return null;
    return { ruleId: 'R5_PAGE_CRASHED', category: 'REAL_DEFECT', strength: 'strong', reason: 'The page threw an uncaught JavaScript error.', evidenceIds: ids(hits) };
  },

  // R6: the test could not find an element → maybe the locator is outdated.
  R6_LOCATOR_NOT_FOUND: (b) => {
    if (!LOCATOR_TIMEOUT.test(errorText(b))) return null;
    const err = b.evidence.filter((e) => e.kind === 'error' || e.kind === 'page-snapshot');
    return { ruleId: 'R6_LOCATOR_NOT_FOUND', category: 'AUTOMATION_ISSUE', strength: 'weak', reason: 'The test timed out waiting for an element; the locator may be outdated.', evidenceIds: ids(err) };
  },

  // R7: an assertion failed while every HTTP call succeeded → the app returned
  // wrong data (or the test expectation is wrong; the AI has to judge).
  R7_WRONG_VALUE_WITH_OK_RESPONSES: (b) => {
    const http = httpItems(b);
    const allOk = http.length > 0 && http.every((e) => (e.status ?? 0) >= 200 && (e.status ?? 0) < 300);
    if (!allOk || !ASSERTION_MISMATCH.test(errorText(b))) return null;
    const err = b.evidence.filter((e) => e.kind === 'error');
    return { ruleId: 'R7_WRONG_VALUE_WITH_OK_RESPONSES', category: 'REAL_DEFECT', strength: 'weak', reason: 'An assertion failed although all HTTP calls succeeded.', evidenceIds: ids([...err, ...http]) };
  },

  // R8: requests were slow or never finished → environment slowness (or flakiness).
  R8_SLOW_OR_PENDING: (b) => {
    const hits = httpItems(b).filter((e) => e.kind === 'pending-request' || (e.durationMs ?? 0) > 3000 || /timeout/i.test(e.failure ?? ''));
    if (!hits.length) return null;
    return { ruleId: 'R8_SLOW_OR_PENDING', category: 'ENVIRONMENT_ISSUE', strength: 'weak', reason: 'Some requests were very slow or never finished.', evidenceIds: ids(hits) };
  },
};

export function runRules(bundle: EvidenceBundle): RuleSignal[] {
  return Object.values(RULES)
    .map((rule) => rule(bundle))
    .filter((s): s is RuleSignal => s !== null);
}

// When signals disagree, rule out the environment first, then test data, then
// call it a defect: the same order a QA engineer checks things in by hand.
const PRIORITY: Category[] = ['FLAKY', 'ENVIRONMENT_ISSUE', 'TEST_DATA_ISSUE', 'REAL_DEFECT', 'AUTOMATION_ISSUE'];
const STRENGTH_RANK = { hard: 3, strong: 2, weak: 1 } as const;

export function pickRuleCategory(signals: RuleSignal[]): { category: Category; confidence: Confidence; top: RuleSignal | null } {
  if (!signals.length) return { category: 'UNKNOWN', confidence: 'low', top: null };
  const sorted = [...signals].sort(
    (a, b) => STRENGTH_RANK[b.strength] - STRENGTH_RANK[a.strength] || PRIORITY.indexOf(a.category) - PRIORITY.indexOf(b.category),
  );
  const top = sorted[0];
  const confidence: Confidence = top.strength === 'hard' ? 'high' : top.strength === 'strong' ? 'medium' : 'low';
  return { category: top.category, confidence, top };
}

const ACTIONS: Record<Category, string> = {
  REAL_DEFECT: 'Log a defect for the development team and attach the cited evidence.',
  AUTOMATION_ISSUE: 'Update the test script (locator or expectation) to match the current application.',
  TEST_DATA_ISSUE: 'Fix or re-seed the test data, then re-run the test.',
  ENVIRONMENT_ISSUE: 'Check the failing service/infrastructure, then re-run. Results from this run are not reliable.',
  FLAKY: 'Find the source of non-determinism (timing, waits, shared state) and stabilise the test.',
  UNKNOWN: 'Investigate manually; there was not enough evidence for an automatic decision.',
};

export function defaultAction(category: Category): string {
  return ACTIONS[category];
}

// Severity heuristic for rules-only mode (the AI can do better).
function ruleSeverity(category: Category, bundle: EvidenceBundle): Severity {
  if (category !== 'REAL_DEFECT') return 'None';
  const hasCrash = bundle.evidence.some((e) => e.kind === 'page-error' || e.status === 500);
  return hasCrash ? 'High' : 'Medium';
}

// Builds a complete verdict from rules alone (used when the AI is off or fails).
export function rulesOnlyVerdict(bundle: EvidenceBundle, signals: RuleSignal[], note?: string): FinalVerdict {
  const { category, confidence, top } = pickRuleCategory(signals);
  return {
    testKey: bundle.testKey,
    title: bundle.title,
    project: bundle.project,
    outcome: bundle.outcome,
    classification: category,
    confidence,
    severity: ruleSeverity(category, bundle),
    evidenceIds: top?.evidenceIds ?? [],
    rootCause: top ? `${top.reason} (rule ${top.ruleId})` : 'No rule matched the evidence.',
    recommendedAction: defaultAction(category),
    flakyCause: null,
    secondaryObservations: signals.filter((s) => s !== top).map((s) => `${s.ruleId}: ${s.reason}`),
    source: 'rules',
    needsReview: category === 'UNKNOWN' || confidence === 'low',
    guardrailNotes: note ? [note] : [],
    signals,
    rulesOnlyClassification: category,
  };
}
