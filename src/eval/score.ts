// ─────────────────────────────────────────────────────────────────────────────
// src/eval/score.ts
// "Is TestSherlock actually right?" Measures it.
//
// In a demo run every faulted test has a KNOWN correct answer
// (faults/demo-profile.json → "expected"). We compare that with:
//   • the final answer (rules + AI + guardrail)
//   • what the rule engine alone would have said
// and report the accuracy of both. Use these real numbers on your resume,
// never invented ones.
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import { config } from '../config';
import type { Category, EvalResult, EvalRow, FinalVerdict, TestRecord } from '../types';

interface FaultProfile {
  name: string;
  tests: Record<string, { faults: string[]; expected: Category }>;
}

export function loadProfile(name: string): FaultProfile | null {
  if (name === 'none') return null;
  try {
    return JSON.parse(fs.readFileSync(config.faultProfileFile(name), 'utf8')) as FaultProfile;
  } catch {
    return null;
  }
}

export function scoreRun(profileName: string, tests: TestRecord[], verdicts: FinalVerdict[]): EvalResult | null {
  const profile = loadProfile(profileName);
  if (!profile) return null;

  const rows: EvalRow[] = [];
  for (const [title, { faults, expected }] of Object.entries(profile.tests)) {
    if (!tests.some((t) => t.title === title)) continue; // test didn't run (e.g. filtered with --grep)
    const verdict = verdicts.find((v) => v.title === title);
    const final = verdict?.classification ?? 'NOT_FAILED';
    const rulesOnly = verdict?.rulesOnlyClassification ?? 'NOT_FAILED';
    rows.push({ title, faults, expected, final, rulesOnly, finalCorrect: final === expected, rulesOnlyCorrect: rulesOnly === expected });
  }

  const triggered = rows.filter((r) => r.final !== 'NOT_FAILED');
  const finalCorrect = triggered.filter((r) => r.finalCorrect).length;
  const rulesOnlyCorrect = triggered.filter((r) => r.rulesOnlyCorrect).length;
  const pct = (n: number) => (triggered.length ? Math.round((n / triggered.length) * 1000) / 1000 : 0);

  return {
    profile: profileName,
    labelled: rows.length,
    triggered: triggered.length,
    finalCorrect,
    rulesOnlyCorrect,
    finalAccuracy: pct(finalCorrect),
    rulesOnlyAccuracy: pct(rulesOnlyCorrect),
    rows,
  };
}
