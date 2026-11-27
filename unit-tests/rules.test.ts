// Unit tests for the rule engine (src/rules/rules.ts). Run with: npm run unit
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { pickRuleCategory, rulesOnlyVerdict, runRules } from '../src/rules/rules';
import { assertionError, bundle, item, timeoutError } from './helpers';

const ruleIds = (b: Parameters<typeof runRules>[0]) => runRules(b).map((s) => s.ruleId);

describe('rule engine', () => {
  test('R1: passed on retry is FLAKY (hard)', () => {
    const b = bundle([timeoutError(), item('E2', { kind: 'retry', summary: 'Failed on attempt 1, PASSED on attempt 2' })], { outcome: 'flaky' });
    const pick = pickRuleCategory(runRules(b));
    assert.equal(pick.category, 'FLAKY');
    assert.equal(pick.confidence, 'high');
  });

  test('R2: 503 with "unreachable" is an ENVIRONMENT_ISSUE', () => {
    const b = bundle([item('E1', { kind: 'api-call', status: 503, body: '{"detail":"inventory-service unreachable"}' })]);
    assert.ok(ruleIds(b).includes('R2_DEPENDENCY_UNAVAILABLE'));
    assert.equal(pickRuleCategory(runRules(b)).category, 'ENVIRONMENT_ISSUE');
  });

  test('R3: plain 500 from the app is a REAL_DEFECT', () => {
    const b = bundle([item('E1', { kind: 'api-call', status: 500, body: '{"detail":"TypeError: Cannot read properties of undefined"}' })]);
    assert.equal(pickRuleCategory(runRules(b)).category, 'REAL_DEFECT');
  });

  test('500 caused by a refused DB connection: environment beats defect', () => {
    const b = bundle([item('E1', { kind: 'api-call', status: 500, body: '{"detail":"connect ECONNREFUSED 10.0.4.21:5432"}' })]);
    assert.deepEqual(ruleIds(b).sort(), ['R2_DEPENDENCY_UNAVAILABLE', 'R3_SERVER_ERROR']);
    assert.equal(pickRuleCategory(runRules(b)).category, 'ENVIRONMENT_ISSUE');
  });

  test('R4: 409 "insufficient stock" is a TEST_DATA_ISSUE', () => {
    const b = bundle([item('E1', { kind: 'api-call', status: 409, body: "{\"error\":\"Insufficient stock for 'USB-C Hub'\"}" })]);
    assert.equal(pickRuleCategory(runRules(b)).category, 'TEST_DATA_ISSUE');
  });

  test('R5: an uncaught page error is a REAL_DEFECT', () => {
    const b = bundle([timeoutError(), item('E2', { kind: 'page-error', summary: 'products.map is not a function' })]);
    assert.equal(pickRuleCategory(runRules(b)).category, 'REAL_DEFECT');
  });

  test('R6: locator timeout alone is a weak AUTOMATION_ISSUE hint', () => {
    const b = bundle([timeoutError(), item('E2', { kind: 'network', status: 200, path: '/api/products' })]);
    const pick = pickRuleCategory(runRules(b));
    assert.equal(pick.category, 'AUTOMATION_ISSUE');
    assert.equal(pick.confidence, 'low');
  });

  test('R7: assertion mismatch while every call succeeded is a weak REAL_DEFECT hint', () => {
    const b = bundle([assertionError(), item('E2', { kind: 'api-call', status: 201, path: '/api/orders' })]);
    assert.ok(ruleIds(b).includes('R7_WRONG_VALUE_WITH_OK_RESPONSES'));
  });

  test('no matching rule gives UNKNOWN', () => {
    assert.equal(pickRuleCategory(runRules(bundle([item('E1', { kind: 'error', summary: 'something odd' })]))).category, 'UNKNOWN');
  });

  test('known limitation: a red-herring 500 fools the rules (the AI is there to fix this)', () => {
    // The real cause is a renamed button; the analytics 500 is just noise.
    const b = bundle([timeoutError(), item('E2', { kind: 'network', status: 500, path: '/api/analytics/event' })]);
    assert.equal(rulesOnlyVerdict(b, runRules(b)).classification, 'REAL_DEFECT');
  });
});
