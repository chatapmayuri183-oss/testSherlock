// Unit tests for the anti-hallucination guardrail and the analyzer, using a FAKE
// model (no API key needed). Run with: npm run unit
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAll, analyzeBundle, type ModelCaller } from '../src/ai/analyzer';
import { applyGuardrail } from '../src/ai/guardrail';
import type { AiVerdict } from '../src/ai/schema';
import { runRules } from '../src/rules/rules';
import { bundle, item, timeoutError } from './helpers';

const answer = (overrides: Partial<AiVerdict> = {}): AiVerdict => ({
  classification: 'AUTOMATION_ISSUE',
  confidence: 'high',
  evidenceIds: ['E1', 'E3'],
  rootCause: 'The button was renamed to "Confirm purchase"; the test still looks for "Place order".',
  recommendedAction: 'Update the locator.',
  severity: 'None',
  flakyCause: null,
  secondaryObservations: [],
  ...overrides,
});

const redHerring = bundle([
  timeoutError(),
  item('E2', { kind: 'network', status: 500, path: '/api/analytics/event' }),
  item('E3', { kind: 'page-snapshot', summary: 'page', detail: '- button "Confirm purchase"' }),
]);

describe('guardrail', () => {
  test('accepts a grounded answer', () => {
    const v = applyGuardrail(answer(), redHerring, runRules(redHerring));
    assert.equal(v.classification, 'AUTOMATION_ISSUE');
    assert.equal(v.source, 'ai');
    assert.equal(v.needsReview, false);
    assert.equal(v.rulesOnlyClassification, 'REAL_DEFECT'); // rules alone would be wrong here
  });

  test('removes invented evidence IDs and lowers confidence', () => {
    const v = applyGuardrail(answer({ evidenceIds: ['E1', 'E99'] }), redHerring, runRules(redHerring));
    assert.deepEqual(v.evidenceIds, ['E1']);
    assert.equal(v.confidence, 'medium');
    assert.equal(v.needsReview, true);
    assert.match(v.guardrailNotes.join(' '), /E99/);
  });

  test('an answer with no valid evidence becomes UNKNOWN', () => {
    const v = applyGuardrail(answer({ evidenceIds: ['E42'] }), redHerring, runRules(redHerring));
    assert.equal(v.classification, 'UNKNOWN');
    assert.equal(v.needsReview, true);
  });

  test('a hard rule overrules the AI', () => {
    const flaky = bundle([timeoutError(), item('E2', { kind: 'retry', summary: 'PASSED on attempt 2' })], { outcome: 'flaky' });
    const v = applyGuardrail(answer({ classification: 'REAL_DEFECT', severity: 'High', evidenceIds: ['E1'] }), flaky, runRules(flaky));
    assert.equal(v.classification, 'FLAKY');
    assert.equal(v.source, 'ai+rule');
    assert.equal(v.severity, 'None');
    assert.ok(v.evidenceIds.includes('E2'));
  });

  test('a defect without a severity defaults to Medium', () => {
    const v = applyGuardrail(answer({ classification: 'REAL_DEFECT', severity: 'None' }), redHerring, runRules(redHerring));
    assert.equal(v.severity, 'Medium');
  });
});

describe('analyzer (with a fake model)', () => {
  test('uses the model answer when it is valid', async () => {
    const fake: ModelCaller = async () => ({ verdict: answer() });
    const v = await analyzeBundle(redHerring, runRules(redHerring), fake);
    assert.equal(v.classification, 'AUTOMATION_ISSUE');
  });

  test('falls back to the rules when the model keeps answering garbage', async () => {
    let calls = 0;
    const fake: ModelCaller = async () => {
      calls++;
      return { verdict: { nonsense: true }, note: 'bad shape' };
    };
    const v = await analyzeBundle(redHerring, runRules(redHerring), fake);
    assert.equal(calls, 2); // one retry
    assert.equal(v.source, 'rules');
    assert.match(v.guardrailNotes[0], /bad shape/);
  });

  test('runs in rules-only mode when there is no model', async () => {
    const { verdicts } = await analyzeAll([redHerring, redHerring], null);
    assert.equal(verdicts.length, 2);
    assert.ok(verdicts.every((v) => v.source === 'rules'));
  });
});
