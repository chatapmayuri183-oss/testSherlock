// ─────────────────────────────────────────────────────────────────────────────
// src/ai/guardrail.ts
// The anti-hallucination check. It runs on EVERY answer Claude gives.
//
//   1. Every evidence ID Claude cites must exist in the bundle.
//      Made-up IDs are removed, and confidence goes down one level.
//   2. No valid evidence cited at all → the answer becomes UNKNOWN.
//   3. A "hard" rule (a fact, like "passed on retry") always wins.
//      If Claude disagrees, the rule's category is used and the test is
//      flagged for human review.
//   4. Severity only applies to real defects.
//
// This is the same idea as testing a chatbot for hallucinations: an answer
// isn't accepted unless it's grounded in a source.
// ─────────────────────────────────────────────────────────────────────────────

import { pickRuleCategory } from '../rules/rules';
import type { Category, Confidence, EvidenceBundle, FinalVerdict, RuleSignal, Severity, VerdictSource } from '../types';
import type { AiVerdict } from './schema';

const lower = (c: Confidence): Confidence => (c === 'high' ? 'medium' : 'low');

export function applyGuardrail(ai: AiVerdict, bundle: EvidenceBundle, signals: RuleSignal[]): FinalVerdict {
  const notes: string[] = [];
  let classification: Category = ai.classification;
  let confidence: Confidence = ai.confidence;
  let source: VerdictSource = 'ai';
  let needsReview = false;

  // Check 1: are the cited evidence IDs real?
  const known = new Set(bundle.evidence.map((e) => e.id));
  const cited = [...new Set(ai.evidenceIds)];
  const valid = cited.filter((id) => known.has(id));
  const invalid = cited.filter((id) => !known.has(id));
  if (invalid.length) {
    notes.push(`AI cited evidence that does not exist (${invalid.join(', ')}); removed and confidence lowered.`);
    confidence = lower(confidence);
    needsReview = true;
  }

  // Check 2: no real evidence → we can't accept the conclusion.
  if (valid.length === 0 && classification !== 'UNKNOWN') {
    notes.push(`AI answered ${classification} without citing any valid evidence, so it was changed to UNKNOWN.`);
    classification = 'UNKNOWN';
    confidence = 'low';
  }

  // Check 3: hard rules are facts and always win.
  const hard = signals.find((s) => s.strength === 'hard');
  const evidenceIds = [...valid];
  if (hard && classification !== hard.category) {
    notes.push(`AI said ${classification}, but rule ${hard.ruleId} proves ${hard.category} ("${hard.reason}"). The rule wins.`);
    classification = hard.category;
    source = 'ai+rule';
    needsReview = true;
    for (const id of hard.evidenceIds) if (!evidenceIds.includes(id)) evidenceIds.push(id);
  }

  // Check 4: severity only means something for real defects.
  let severity: Severity = classification === 'REAL_DEFECT' ? ai.severity : 'None';
  if (classification === 'REAL_DEFECT' && severity === 'None') {
    severity = 'Medium';
    notes.push('AI gave no severity for a defect; defaulted to Medium.');
  }

  if (classification === 'UNKNOWN' || confidence === 'low') needsReview = true;

  return {
    testKey: bundle.testKey,
    title: bundle.title,
    project: bundle.project,
    outcome: bundle.outcome,
    classification,
    confidence,
    severity,
    evidenceIds,
    rootCause: ai.rootCause,
    recommendedAction: ai.recommendedAction,
    flakyCause: classification === 'FLAKY' ? ai.flakyCause : null,
    secondaryObservations: ai.secondaryObservations,
    source,
    needsReview,
    guardrailNotes: notes,
    signals,
    rulesOnlyClassification: pickRuleCategory(signals).category,
  };
}
