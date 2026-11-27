// ─────────────────────────────────────────────────────────────────────────────
// src/verdict/release-verdict.ts
// One decision for the whole run: GO, NO-GO or INCONCLUSIVE.
//
// These are fixed rules on purpose, not AI. A release decision must be
// predictable and auditable: same inputs → same answer, every time.
//
//   NO-GO         → at least one REAL_DEFECT with severity Critical or High
//   INCONCLUSIVE  → no blocking defect, but environment problems or UNKNOWN
//                   failures mean the results can't be trusted yet
//   GO            → otherwise (flaky / automation / test-data issues become warnings)
// ─────────────────────────────────────────────────────────────────────────────

import type { FinalVerdict, ReleaseVerdict, RunFile } from '../types';

const list = (vs: FinalVerdict[]) => vs.map((v) => `"${v.title}"`).join(', ');

export function decideRelease(run: Pick<RunFile, 'totals'>, verdicts: FinalVerdict[]): ReleaseVerdict {
  const by = (c: FinalVerdict['classification']) => verdicts.filter((v) => v.classification === c);
  const defects = by('REAL_DEFECT');
  const blocking = defects.filter((v) => v.severity === 'Critical' || v.severity === 'High');
  const minorDefects = defects.filter((v) => !blocking.includes(v));
  const env = by('ENVIRONMENT_ISSUE');
  const unknown = by('UNKNOWN');
  const reasons: string[] = [];
  const warnings: string[] = [];

  if (run.totals.total === 0) {
    return { decision: 'INCONCLUSIVE', reasons: ['No tests ran.'], warnings };
  }

  let decision: ReleaseVerdict['decision'];
  if (blocking.length) {
    decision = 'NO-GO';
    reasons.push(`${blocking.length} high/critical defect(s): ${list(blocking)}.`);
  } else if (env.length || unknown.length) {
    decision = 'INCONCLUSIVE';
    if (env.length) reasons.push(`${env.length} test(s) failed because of the environment, so their features were not really tested: ${list(env)}.`);
    if (unknown.length) reasons.push(`${unknown.length} failure(s) could not be explained automatically: ${list(unknown)}.`);
  } else {
    decision = 'GO';
    reasons.push(
      verdicts.length ? 'No blocking defects and no environment problems.' : `All ${run.totals.total} tests passed.`,
    );
  }

  // Warnings: things a release manager should know even when the decision is GO.
  if (minorDefects.length) warnings.push(`${minorDefects.length} medium/low defect(s): ${list(minorDefects)}.`);
  if (decision === 'NO-GO' && env.length) warnings.push(`${env.length} environment failure(s) too: ${list(env)}.`);
  if (decision === 'NO-GO' && unknown.length) warnings.push(`${unknown.length} unexplained failure(s): ${list(unknown)}.`);
  const flaky = by('FLAKY');
  if (flaky.length) warnings.push(`${flaky.length} flaky test(s) passed only on retry: ${list(flaky)}.`);
  const notVerified = [...by('AUTOMATION_ISSUE'), ...by('TEST_DATA_ISSUE')];
  if (notVerified.length) warnings.push(`${notVerified.length} test(s) did not verify their feature (automation or test-data problem): ${list(notVerified)}.`);
  const review = verdicts.filter((v) => v.needsReview);
  if (review.length) warnings.push(`${review.length} result(s) are flagged for human review.`);

  return { decision, reasons, warnings };
}
