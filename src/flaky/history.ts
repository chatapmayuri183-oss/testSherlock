// ─────────────────────────────────────────────────────────────────────────────
// src/flaky/history.ts
// Flaky test detection.
//
// Two signals:
//   1. Inside one run: a test that failed and then PASSED on retry → flaky.
//      (Playwright reports this as outcome "flaky".)
//   2. Across runs: history.json remembers the last N results of every test.
//      A test that keeps switching between pass and fail is flaky too.
//
// Important: healthy runs (`npm test`) and fault-injected runs (`npm run demo`)
// are compared separately. Otherwise every faulted test would look "flaky"
// just because it passes in healthy runs and fails in demo runs.
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config';
import type { FlakyLabel, FlakyStat, RunFile, TestOutcome } from '../types';

export interface HistoryRun {
  runId: string;
  finishedAt: string;
  profile: string;
  results: Record<string, { title: string; outcome: TestOutcome }>;
}
export interface HistoryFile {
  runs: HistoryRun[];
}

const historyPath = () => path.join(config.outputDir, 'history.json');

export function readHistory(): HistoryFile {
  try {
    return JSON.parse(fs.readFileSync(historyPath(), 'utf8')) as HistoryFile;
  } catch {
    return { runs: [] };
  }
}

// Called by the reporter after every Playwright run.
export function appendRunToHistory(run: RunFile): HistoryFile {
  const history = readHistory();
  const results: HistoryRun['results'] = {};
  for (const t of run.tests) {
    if (t.outcome !== 'skipped') results[t.testKey] = { title: t.title, outcome: t.outcome };
  }
  history.runs.push({ runId: run.runId, finishedAt: run.finishedAt, profile: run.profile, results });
  history.runs = history.runs.slice(-config.historySize);
  fs.mkdirSync(config.outputDir, { recursive: true });
  fs.writeFileSync(historyPath(), JSON.stringify(history, null, 2));
  return history;
}

// Works out a flakiness label for each test, using only runs with the same profile.
export function computeFlakyStats(history: HistoryFile, profile: string): FlakyStat[] {
  const runs = history.runs.filter((r) => r.profile === profile);
  const byTest = new Map<string, { title: string; outcomes: TestOutcome[] }>();
  for (const run of runs) {
    for (const [key, r] of Object.entries(run.results)) {
      const entry = byTest.get(key) ?? { title: r.title, outcomes: [] };
      entry.outcomes.push(r.outcome);
      byTest.set(key, entry);
    }
  }
  return [...byTest.entries()]
    .map(([testKey, { title, outcomes }]) => ({ testKey, title, ...labelFor(outcomes) }))
    .sort((a, b) => b.inconsistency - a.inconsistency || a.title.localeCompare(b.title));
}

// The flakiness rule (kept simple so it's easy to explain):
//   inconsistency = (flaky runs + the smaller of passed/failed runs) / runs seen
//   HIGHLY_FLAKY      → inconsistency ≥ 0.4 over at least 3 runs
//   POTENTIALLY_FLAKY → any inconsistency at all (e.g. passed on retry once)
//   STABLE            → always the same result
export function labelFor(outcomes: TestOutcome[]): { runsSeen: number; history: TestOutcome[]; label: FlakyLabel; inconsistency: number } {
  const passed = outcomes.filter((o) => o === 'passed').length;
  const failed = outcomes.filter((o) => o === 'failed').length;
  const flaky = outcomes.filter((o) => o === 'flaky').length;
  const runsSeen = outcomes.length;
  const inconsistency = runsSeen === 0 ? 0 : (flaky + Math.min(passed, failed)) / runsSeen;
  const label: FlakyLabel = inconsistency >= 0.4 && runsSeen >= 3 ? 'HIGHLY_FLAKY' : inconsistency > 0 ? 'POTENTIALLY_FLAKY' : 'STABLE';
  return { runsSeen, history: outcomes, label, inconsistency: Math.round(inconsistency * 100) / 100 };
}
