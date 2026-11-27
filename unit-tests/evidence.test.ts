// Unit tests for redaction, evidence bundles, flaky labels and the run verdict.
// Run with: npm run unit
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBundle } from '../src/evidence/build-bundle';
import { REDACTED, redactText } from '../src/evidence/redact';
import { computeFlakyStats, labelFor } from '../src/flaky/history';
import { decideRelease } from '../src/verdict/release-verdict';
import { rulesOnlyVerdict } from '../src/rules/rules';
import type { FinalVerdict } from '../src/types';
import { bundle, item } from './helpers';

describe('redaction', () => {
  test('removes passwords and tokens from JSON bodies', () => {
    const out = redactText('{"username":"qa.tester","password":"Secret123!","nested":{"token":"tok_abc"}}')!;
    assert.ok(!out.includes('Secret123!'));
    assert.ok(!out.includes('tok_abc'));
    assert.ok(out.includes('qa.tester'));
    assert.ok(out.includes(REDACTED));
  });

  test('removes Bearer tokens and the fault-injection header from plain text', () => {
    const out = redactText('Authorization: Bearer abc.def.ghi sent with x-demo-fault')!;
    assert.ok(!out.includes('abc.def.ghi'));
    assert.ok(!out.includes('x-demo-fault'));
  });
});

describe('evidence bundle', () => {
  test('numbers evidence E1..En and explains a flaky retry', () => {
    const b = buildBundle({ testKey: 'k', title: 't', file: 'f.ts', line: 3, project: 'api', outcome: 'flaky' }, [
      {
        retry: 0,
        status: 'failed',
        durationMs: 3000,
        errorMessage: '\u001b[31mTimeout 3000ms exceeded\u001b[39m',
        log: {
          network: [],
          console: [],
          pageErrors: [],
          api: [{ method: 'GET', path: '/api/products/1', status: null, durationMs: 3001, startedAtMs: 0, error: 'Timeout 3000ms exceeded' }],
        },
      },
      { retry: 1, status: 'passed', durationMs: 50 },
    ]);
    assert.deepEqual(b.evidence.map((e) => e.id), ['E1', 'E2', 'E3']);
    assert.equal(b.evidence[0].summary, 'Timeout 3000ms exceeded'); // colour codes stripped
    assert.equal(b.evidence[1].kind, 'api-call');
    assert.match(b.evidence[2].summary, /PASSED on attempt 2/);
    assert.equal(b.testType, 'api');
  });
});

describe('flaky detection', () => {
  test('labels', () => {
    assert.equal(labelFor(['passed', 'passed', 'passed']).label, 'STABLE');
    assert.equal(labelFor(['failed', 'failed']).label, 'STABLE'); // consistently failing is not flaky
    assert.equal(labelFor(['passed', 'flaky']).label, 'POTENTIALLY_FLAKY');
    assert.equal(labelFor(['passed', 'failed', 'passed', 'failed']).label, 'HIGHLY_FLAKY');
  });

  test('healthy and demo runs are not mixed', () => {
    const history = {
      runs: [
        { runId: '1', finishedAt: '', profile: 'none', results: { k: { title: 't', outcome: 'passed' as const } } },
        { runId: '2', finishedAt: '', profile: 'demo', results: { k: { title: 't', outcome: 'failed' as const } } },
        { runId: '3', finishedAt: '', profile: 'none', results: { k: { title: 't', outcome: 'passed' as const } } },
      ],
    };
    assert.equal(computeFlakyStats(history, 'none')[0].label, 'STABLE');
  });
});

describe('run verdict', () => {
  const v = (classification: FinalVerdict['classification'], severity: FinalVerdict['severity'] = 'None'): FinalVerdict => ({
    ...rulesOnlyVerdict(bundle([item('E1', { kind: 'error', summary: 'x' })]), []),
    classification,
    severity,
  });
  const totals = { total: 10, passed: 8, failed: 2, flaky: 0, skipped: 0 };

  test('a high-severity defect blocks the release', () => {
    assert.equal(decideRelease({ totals }, [v('REAL_DEFECT', 'High')]).decision, 'NO-GO');
  });
  test('environment problems make the run inconclusive', () => {
    assert.equal(decideRelease({ totals }, [v('ENVIRONMENT_ISSUE')]).decision, 'INCONCLUSIVE');
  });
  test('only flaky tests: GO with a warning', () => {
    const r = decideRelease({ totals }, [v('FLAKY')]);
    assert.equal(r.decision, 'GO');
    assert.equal(r.warnings.length >= 1, true);
  });
  test('all passed: GO', () => {
    assert.equal(decideRelease({ totals: { ...totals, passed: 10, failed: 0 } }, []).decision, 'GO');
  });
});
