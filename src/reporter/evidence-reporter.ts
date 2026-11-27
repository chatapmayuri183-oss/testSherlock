// ─────────────────────────────────────────────────────────────────────────────
// src/reporter/evidence-reporter.ts
// A custom Playwright reporter (registered in playwright.config.ts).
//
// Playwright calls:
//   onTestEnd → after every attempt of every test (we store the result)
//   onEnd     → once, after the whole run
//
// In onEnd we:
//   1. Work out each test's final outcome (passed / failed / flaky / skipped)
//   2. Build an evidence bundle for every failed or flaky test
//   3. Write  testsherlock-output/run.json
//   4. Add the run to  testsherlock-output/history.json  (for flaky detection)
//
// It does NOT call the AI. Collecting is free and repeatable; analysing is a
// separate step (`npm run triage`), so you can re-run the analysis without
// re-running the tests.
// ─────────────────────────────────────────────────────────────────────────────

import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config';
import { buildBundle, type AttemptData } from '../evidence/build-bundle';
import { appendRunToHistory } from '../flaky/history';
import { EVIDENCE_ATTACHMENT, type EvidenceBundle, type EvidenceLog, type RunFile, type TestOutcome, type TestRecord } from '../types';

const rel = (file: string) => path.relative(config.root, file).split(path.sep).join('/');

class EvidenceReporter implements Reporter {
  private readonly startedAt = new Date();
  private readonly results = new Map<string, { test: TestCase; attempts: TestResult[] }>();

  printsToStdio() {
    return false; // the 'list' reporter prints the test lines; we only print one summary line
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const entry = this.results.get(test.id) ?? { test, attempts: [] };
    entry.attempts.push(result);
    this.results.set(test.id, entry);
  }

  async onEnd(result: FullResult) {
    const tests: TestRecord[] = [];
    const bundles: EvidenceBundle[] = [];

    for (const { test, attempts } of this.results.values()) {
      const project = test.parent.project()?.name ?? 'default';
      const file = rel(test.location.file);
      const outcome = toOutcome(test);
      const testKey = `${project} › ${file} › ${test.title}`;

      tests.push({
        testKey,
        title: test.title,
        file,
        project,
        outcome,
        attempts: attempts.length,
        durationMs: attempts.reduce((sum, a) => sum + a.duration, 0),
      });

      if (outcome === 'failed' || outcome === 'flaky') {
        bundles.push(buildBundle({ testKey, title: test.title, file, line: test.location.line, project, outcome }, attempts.map(toAttemptData)));
      }
    }

    const count = (o: TestOutcome) => tests.filter((t) => t.outcome === o).length;
    const finishedAt = new Date();
    const run: RunFile = {
      runId: finishedAt.toISOString().replace(/[:.]/g, '-'),
      startedAt: this.startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: Math.round(result.duration),
      profile: config.faultProfile,
      totals: { total: tests.length, passed: count('passed'), failed: count('failed'), flaky: count('flaky'), skipped: count('skipped') },
      tests,
      bundles,
    };

    fs.mkdirSync(config.outputDir, { recursive: true });
    fs.writeFileSync(path.join(config.outputDir, 'run.json'), JSON.stringify(run, null, 2));
    appendRunToHistory(run);

    console.log(
      `\n🔍 TestSherlock: collected evidence for ${bundles.length} failed/flaky test(s) → testsherlock-output/run.json` +
        (bundles.length ? '\n   Next: run  npm run triage  to analyse them.' : ''),
    );
  }
}

// Final outcome of a test across all its attempts.
function toOutcome(test: TestCase): TestOutcome {
  switch (test.outcome()) {
    case 'flaky':
      return 'flaky';
    case 'unexpected':
      return 'failed';
    case 'skipped':
      return 'skipped';
    default:
      return 'passed';
  }
}

// Pulls what we need out of one Playwright attempt.
function toAttemptData(result: TestResult): AttemptData {
  const error = result.errors[0] ?? result.error;
  const attachment = (name: string) => result.attachments.find((a) => a.name === name);

  let log: EvidenceLog | undefined;
  const evidence = attachment(EVIDENCE_ATTACHMENT);
  if (evidence?.body) {
    try {
      log = JSON.parse(evidence.body.toString('utf8')) as EvidenceLog;
    } catch {
      log = undefined;
    }
  }

  return {
    retry: result.retry,
    status: result.status,
    durationMs: result.duration,
    errorMessage: error?.message,
    errorSnippet: error?.snippet,
    errorLocation: error?.location ? { file: rel(error.location.file), line: error.location.line } : undefined,
    log,
    screenshot: attachment('screenshot')?.path ? rel(attachment('screenshot')!.path!) : undefined,
    trace: attachment('trace')?.path ? rel(attachment('trace')!.path!) : undefined,
  };
}

export default EvidenceReporter;
