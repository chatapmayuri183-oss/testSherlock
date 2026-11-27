// Unit tests for the Gemini provider (src/ai/gemini.ts) using a FAKE Gemini server,
// plus the provider choice in src/config.ts.
// No network, no API key, no waiting (sleep is faked too). Run with: npm run unit
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAll } from '../src/ai/analyzer';
import { createGeminiCaller, geminiUrl, parseGoogleError } from '../src/ai/gemini';
import { AiDisabledError } from '../src/ai/model-caller';
import { resolveProvider } from '../src/config';
import { bundle, timeoutError } from './helpers';

const VERDICT = {
  classification: 'AUTOMATION_ISSUE',
  confidence: 'high',
  evidenceIds: ['E1'],
  rootCause: 'Button renamed.',
  recommendedAction: 'Update the locator.',
  severity: 'None',
  flakyCause: null,
  secondaryObservations: [],
};

// The real answer Google gives for a wrong key (copied from a live call with a fake key).
const INVALID_KEY_BODY = JSON.stringify({
  error: {
    code: 400,
    message: 'API key not valid. Please pass a valid API key.',
    status: 'INVALID_ARGUMENT',
    details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com' }],
  },
});

// A 429 in Google's usual format: which quota was hit + how long to wait.
const quota429 = (quotaId: string, retryDelay = '7s', message = 'You exceeded your current quota.') =>
  new Response(
    JSON.stringify({
      error: {
        code: 429,
        message,
        status: 'RESOURCE_EXHAUSTED',
        details: [
          { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId, quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests' }] },
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay },
        ],
      },
    }),
    { status: 429 },
  );

// Builds a fake `fetch` that returns the given responses in order and records the requests.
function fakeGemini(responses: Response[]) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('no more fake responses');
    return next;
  }) as unknown as typeof fetch;
  return { fetchImpl, requests };
}

// A normal Gemini answer. Thinking parts (thought: true) come first and must be skipped.
const ok = (content: unknown, finishReason = 'STOP') =>
  new Response(
    JSON.stringify({
      candidates: [{ finishReason, content: { role: 'model', parts: [{ text: 'thinking…', thought: true }, { text: JSON.stringify(content) }] } }],
    }),
    { status: 200 },
  );

const sleeps: number[] = [];
const fakeSleep = async (ms: number) => {
  sleeps.push(ms);
};
const base = { apiKey: 'AIza_test', model: 'gemini-3.5-flash-lite', sleep: fakeSleep, minIntervalMs: 0 };

describe('Gemini provider', () => {
  test('sends a JSON-schema request with the key in a header and parses the answer', async () => {
    const { fetchImpl, requests } = fakeGemini([ok(VERDICT)]);
    const call = createGeminiCaller({ ...base, effort: 'low', fetchImpl });

    const { verdict } = await call('system prompt', 'user message');
    assert.deepEqual(verdict, VERDICT);

    const { url, init } = requests[0];
    const body = JSON.parse(String(init.body));
    assert.equal(url, geminiUrl('gemini-3.5-flash-lite'));
    assert.ok(!url.includes('AIza_test'), 'the key must never be in the URL');
    assert.equal((init.headers as Record<string, string>)['x-goog-api-key'], 'AIza_test');
    assert.equal(body.systemInstruction.parts[0].text, 'system prompt');
    assert.equal(body.contents[0].parts[0].text, 'user message');
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.equal(body.generationConfig.responseJsonSchema.type, 'object');
    assert.equal(body.generationConfig.responseJsonSchema.$schema, undefined);
    assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'LOW');
  });

  test('does not send thinkingLevel to older Gemini 2.x models', async () => {
    const { fetchImpl, requests } = fakeGemini([ok(VERDICT)]);
    await createGeminiCaller({ ...base, model: 'gemini-2.5-flash', fetchImpl })('s', 'u');
    assert.equal(JSON.parse(String(requests[0].init.body)).generationConfig.thinkingConfig, undefined);
  });

  test('waits for Google\'s retryDelay on a per-minute 429, then retries', async () => {
    sleeps.length = 0;
    const { fetchImpl, requests } = fakeGemini([quota429('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '7s'), ok(VERDICT)]);
    const { verdict } = await createGeminiCaller({ ...base, fetchImpl })('s', 'u');
    assert.deepEqual(verdict, VERDICT);
    assert.equal(requests.length, 2);
    assert.deepEqual(sleeps, [7250]);
  });

  test('stops using the AI when the DAILY quota is used up', async () => {
    const { fetchImpl } = fakeGemini([quota429('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '30s')]);
    await assert.rejects(createGeminiCaller({ ...base, fetchImpl })('s', 'u'), AiDisabledError);
  });

  test('stops using the AI when the model has no free-tier quota ("limit: 0")', async () => {
    const { fetchImpl } = fakeGemini([quota429('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '30s', 'Quota exceeded for metric: x, limit: 0, model: y')]);
    await assert.rejects(createGeminiCaller({ ...base, fetchImpl })('s', 'u'), /no free-tier quota/);
  });

  test('retries when Gemini is busy (503), then gives up with a note', async () => {
    sleeps.length = 0;
    const busy = () => new Response('{"error":{"code":503,"message":"The model is overloaded."}}', { status: 503 });
    const { fetchImpl, requests } = fakeGemini([busy(), busy(), busy()]);
    const { verdict, note } = await createGeminiCaller({ ...base, fetchImpl })('s', 'u');
    assert.equal(verdict, null);
    assert.match(note ?? '', /503.*overloaded/);
    assert.equal(requests.length, 3); // first try + 2 retries
    assert.deepEqual(sleeps, [5250, 10250]); // 5s, then 10s
  });

  test('an invalid key switches the whole run to rules-only', async () => {
    const { fetchImpl } = fakeGemini([new Response(INVALID_KEY_BODY, { status: 400 })]);
    const call = createGeminiCaller({ ...base, apiKey: 'bad', fetchImpl });
    const b = bundle([timeoutError()]);
    const { verdicts, aiNote } = await analyzeAll([b, b], call);
    assert.equal(aiNote, 'invalid Gemini API key');
    assert.ok(verdicts.every((v) => v.source === 'rules'));
  });

  test('reports a cut-off answer instead of crashing', async () => {
    const { fetchImpl } = fakeGemini([ok(VERDICT, 'MAX_TOKENS')]);
    const { verdict, note } = await createGeminiCaller({ ...base, fetchImpl })('s', 'u');
    assert.equal(verdict, null);
    assert.match(note ?? '', /cut off/);
  });

  test('leaves a gap between calls to respect the free per-minute limit', async () => {
    sleeps.length = 0;
    const { fetchImpl } = fakeGemini([ok(VERDICT), ok(VERDICT)]);
    const call = createGeminiCaller({ ...base, minIntervalMs: 4500, fetchImpl });
    await call('s', 'u');
    await call('s', 'u');
    assert.equal(sleeps.length, 1);
    assert.ok(sleeps[0] > 4000 && sleeps[0] <= 4500, `expected ~4.5s gap, got ${sleeps[0]}ms`);
  });

  test('reads Google error details', () => {
    const info = parseGoogleError(INVALID_KEY_BODY);
    assert.equal(info.isInvalidKey, true);
    assert.equal(info.isDailyQuota, false);
    assert.equal(parseGoogleError('{"error":{"code":"quota_exceeded","message":"daily"}}').isDailyQuota, true);
    assert.equal(parseGoogleError('not json').message, 'not json');
  });
});

describe('Provider choice (.env)', () => {
  test('uses the provider that has a key when none is chosen', () => {
    assert.equal(resolveProvider({ GEMINI_API_KEY: 'x' }).provider, 'gemini');
    assert.equal(resolveProvider({ GROQ_API_KEY: 'x', GEMINI_API_KEY: 'y' }).provider, 'groq');
    assert.equal(resolveProvider({ ANTHROPIC_API_KEY: 'x' }).provider, 'claude');
    assert.equal(resolveProvider({ GEMINI_API_KEY: 'x' }).disabledReason, '');
  });

  test('explains what is missing', () => {
    assert.match(resolveProvider({}).disabledReason, /No AI key/);
    assert.match(resolveProvider({ TESTSHERLOCK_PROVIDER: 'gemini' }).disabledReason, /GEMINI_API_KEY/);
    assert.match(resolveProvider({ TESTSHERLOCK_PROVIDER: 'groq', GEMINI_API_KEY: 'x' }).disabledReason, /GROQ_API_KEY/);
    assert.match(resolveProvider({ TESTSHERLOCK_PROVIDER: 'openai', GROQ_API_KEY: 'x' }).disabledReason, /Unknown/);
    assert.match(resolveProvider({ TESTSHERLOCK_AI: 'off', GEMINI_API_KEY: 'x' }).disabledReason, /TESTSHERLOCK_AI=off/);
  });
});
