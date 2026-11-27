// ─────────────────────────────────────────────────────────────────────────────
// src/evidence/build-bundle.ts
// Turns the raw data of one failed test into an "evidence bundle":
// a numbered list of facts (E1, E2, E3…) that the rules and the AI can cite.
//
// Input:  the attempts Playwright recorded for one test (error, evidence log,
//         screenshot, trace) and some test info.
// Output: an EvidenceBundle (see src/types.ts).
//
// It's a pure function (no files, no network), which is why it's easy to unit-test.
// ─────────────────────────────────────────────────────────────────────────────

import { config } from '../config';
import type { EvidenceBundle, EvidenceItem, EvidenceLog, NetworkEntry, TestOutcome } from '../types';
import { redactText, stripAnsi, truncate } from './redact';

export interface AttemptData {
  retry: number; // 0 = first run, 1 = first retry
  status: string; // passed | failed | timedOut | interrupted | skipped
  durationMs: number;
  errorMessage?: string;
  errorSnippet?: string;
  errorLocation?: { file: string; line: number };
  log?: EvidenceLog; // from tests/fixtures.ts (only present for failed attempts)
  screenshot?: string;
  trace?: string;
}

export interface TestMeta {
  testKey: string;
  title: string;
  file: string;
  line: number;
  project: string;
  outcome: TestOutcome;
}

type DraftItem = Omit<EvidenceItem, 'id'>;

const firstLine = (text: string) => text.split('\n').find((l) => l.trim().length > 0)?.trim() ?? text;
const clean = (text: string | undefined, max = config.maxBodyChars) => truncate(redactText(text), max);

export function buildBundle(meta: TestMeta, attempts: AttemptData[]): EvidenceBundle {
  // Use the FIRST failed attempt as the main source of evidence.
  const failed = attempts.filter((a) => a.status !== 'passed' && a.status !== 'skipped');
  const primary = failed[0] ?? attempts[0];
  const items: DraftItem[] = [];

  // E1: the error message Playwright reported
  if (primary?.errorMessage) {
    const message = stripAnsi(primary.errorMessage);
    items.push({
      kind: 'error',
      summary: firstLine(message),
      detail: clean(message, config.maxErrorChars),
    });
  }

  // The test code around the failing line
  if (primary?.errorSnippet) {
    const where = primary.errorLocation ? `${primary.errorLocation.file}:${primary.errorLocation.line}` : meta.file;
    items.push({ kind: 'test-code', summary: `Test failed at ${where}`, detail: stripAnsi(primary.errorSnippet) });
  }

  const log = primary?.log;
  if (log) {
    // Calls made directly by API tests
    for (const call of log.api) {
      items.push({
        kind: 'api-call',
        summary: `${call.method} ${call.path} → ${call.status ?? 'NO RESPONSE'} (${call.durationMs} ms)${call.error ? ` · ${call.error}` : ''}`,
        detail: joinBodies(call.requestBody, call.responseBody),
        method: call.method,
        path: call.path,
        status: call.status,
        durationMs: call.durationMs,
        body: call.responseBody,
        failure: call.error,
      });
    }

    // Requests made by the browser (UI tests)
    for (const req of selectNetwork(log.network)) {
      const kind = req.pending ? 'pending-request' : req.status === null ? 'network-failure' : 'network';
      const outcome = req.pending ? `still waiting after ${req.durationMs} ms` : req.status === null ? `FAILED: ${req.failure}` : `${req.status} (${req.durationMs} ms)`;
      items.push({
        kind,
        summary: `Browser ${req.method} ${req.path} → ${outcome}`,
        detail: joinBodies(req.requestBody, req.responseBody),
        method: req.method,
        path: req.path,
        status: req.status,
        durationMs: req.durationMs,
        body: req.responseBody,
        failure: req.failure ?? (req.pending ? 'pending' : undefined),
      });
    }

    // Uncaught JavaScript errors in the page = the frontend crashed
    for (const err of log.pageErrors) {
      items.push({ kind: 'page-error', summary: `Uncaught error in the page: ${err.message}`, detail: err.stack });
    }

    // Browser console errors/warnings (deduplicated, max 5)
    for (const text of [...new Set(log.console.map((c) => `console.${c.type}: ${c.text}`))].slice(0, 5)) {
      items.push({ kind: 'console', summary: text });
    }

    // What the user would have seen (ARIA snapshot = page as text)
    if (log.pageSnapshot) {
      items.push({
        kind: 'page-snapshot',
        summary: `Page content at ${log.pageUrl ?? 'unknown URL'} when the test failed (ARIA snapshot)`,
        detail: truncate(log.pageSnapshot, config.maxSnapshotChars),
      });
    }
  }

  // Last item: what happened on retry
  items.push(retryItem(meta.outcome, attempts));

  return {
    ...meta,
    testType: meta.project === 'api' ? 'api' : 'ui',
    attempts: attempts.length,
    evidence: items.map((item, i) => ({ id: `E${i + 1}`, ...item })),
    artifacts: { screenshot: primary?.screenshot, trace: primary?.trace },
  };
}

function joinBodies(requestBody?: string, responseBody?: string): string | undefined {
  const parts = [];
  if (requestBody) parts.push(`Request body: ${requestBody}`);
  if (responseBody) parts.push(`Response body: ${responseBody}`);
  return parts.length ? parts.join('\n') : undefined;
}

// Keeps the browser requests that matter: all /api/ calls, plus any page
// request that failed, errored or never finished. Sorted by time.
function selectNetwork(entries: NetworkEntry[]): NetworkEntry[] {
  const relevant = entries
    .filter((e) => e.path.startsWith('/api/') || e.pending || e.status === null || (e.status ?? 0) >= 400)
    .sort((a, b) => a.startedAtMs - b.startedAtMs);
  if (relevant.length <= config.maxNetworkItems) return relevant;
  // Too many: keep the problems first, then the most recent successful ones.
  const problems = relevant.filter((e) => e.pending || e.status === null || (e.status ?? 0) >= 400);
  const ok = relevant.filter((e) => !problems.includes(e)).slice(-(config.maxNetworkItems - problems.length));
  return [...problems, ...ok].sort((a, b) => a.startedAtMs - b.startedAtMs).slice(0, config.maxNetworkItems);
}

function retryItem(outcome: TestOutcome, attempts: AttemptData[]): DraftItem {
  const n = attempts.length;
  if (outcome === 'flaky') {
    const firstPass = attempts.findIndex((a) => a.status === 'passed') + 1;
    return { kind: 'retry', summary: `Failed on attempt 1, PASSED on attempt ${firstPass} of ${n} (passed on retry, nothing was changed)` };
  }
  const errors = attempts.map((a) => (a.errorMessage ? firstLine(stripAnsi(a.errorMessage)) : a.status));
  const same = errors.every((e) => e === errors[0]);
  return {
    kind: 'retry',
    summary: n > 1 ? `Failed on all ${n} attempts${same ? ' with the same error each time' : ' (errors differed between attempts)'}` : 'Failed on its only attempt (no retry)',
  };
}
