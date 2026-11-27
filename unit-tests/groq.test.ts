// Unit tests for the Groq provider (src/ai/groq.ts) using a FAKE Groq server:
// no network, no API key, no waiting (sleep is faked too). Run with: npm run unit
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAll } from '../src/ai/analyzer';
import { createGroqCaller, groqJsonSchema, parseGroqDuration, GROQ_URL } from '../src/ai/groq';
import { AiDisabledError } from '../src/ai/model-caller';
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

// Builds a fake `fetch` that returns the given responses in order and records the requests.
function fakeGroq(responses: Response[]) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('no more fake responses');
    return next;
  }) as unknown as typeof fetch;
  return { fetchImpl, requests };
}

const ok = (content: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }] }), { status: 200, headers });

const sleeps: number[] = [];
const fakeSleep = async (ms: number) => {
  sleeps.push(ms);
};

describe('Groq provider', () => {
  test('sends a strict JSON-schema request and parses the answer', async () => {
    const { fetchImpl, requests } = fakeGroq([ok(VERDICT)]);
    const call = createGroqCaller({ apiKey: 'gsk_test', model: 'openai/gpt-oss-120b', effort: 'low', fetchImpl, sleep: fakeSleep });

    const { verdict } = await call('system prompt', 'user message');
    assert.deepEqual(verdict, VERDICT);

    const { url, init } = requests[0];
    const body = JSON.parse(String(init.body));
    assert.equal(url, GROQ_URL);
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer gsk_test');
    assert.equal(body.model, 'openai/gpt-oss-120b');
    assert.equal(body.response_format.type, 'json_schema');
    assert.equal(body.response_format.json_schema.strict, true);
    assert.equal(body.reasoning_effort, 'low');
    assert.equal(body.include_reasoning, false);
    assert.equal(body.messages[0].role, 'system');
  });

  test('the JSON schema is strict-mode friendly', () => {
    const schema = groqJsonSchema() as { $schema?: string; additionalProperties: boolean; required: string[]; properties: object };
    assert.equal(schema.$schema, undefined);
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual([...schema.required].sort(), Object.keys(schema.properties).sort()); // every field required
  });

  test('waits and retries when Groq says 429 (per-minute limit)', async () => {
    sleeps.length = 0;
    const { fetchImpl, requests } = fakeGroq([new Response('{"error":{"message":"rate limit"}}', { status: 429, headers: { 'retry-after': '7' } }), ok(VERDICT)]);
    const call = createGroqCaller({ apiKey: 'k', model: 'openai/gpt-oss-120b', fetchImpl, sleep: fakeSleep });
    const { verdict } = await call('s', 'u');
    assert.deepEqual(verdict, VERDICT);
    assert.equal(requests.length, 2);
    assert.equal(sleeps[0], 7250);
  });

  test('stops using the AI when the DAILY limit is reached', async () => {
    const { fetchImpl } = fakeGroq([new Response('{}', { status: 429, headers: { 'retry-after': '3600' } })]);
    const call = createGroqCaller({ apiKey: 'k', model: 'openai/gpt-oss-120b', fetchImpl, sleep: fakeSleep });
    await assert.rejects(call('s', 'u'), AiDisabledError);
  });

  test('slows down on its own when few tokens are left this minute', async () => {
    sleeps.length = 0;
    const { fetchImpl } = fakeGroq([ok(VERDICT, { 'x-ratelimit-remaining-tokens': '500', 'x-ratelimit-reset-tokens': '2.5s' }), ok(VERDICT)]);
    const call = createGroqCaller({ apiKey: 'k', model: 'openai/gpt-oss-120b', fetchImpl, sleep: fakeSleep });
    await call('s', 'u');
    await call('s', 'u');
    assert.equal(sleeps.length, 1);
    assert.ok(sleeps[0] > 2000 && sleeps[0] <= 2750, `expected ~2.5s pause, got ${sleeps[0]}ms`);
  });

  test('an invalid key switches the whole run to rules-only', async () => {
    const { fetchImpl } = fakeGroq([new Response('{"error":{"message":"Invalid API Key"}}', { status: 401 })]);
    const call = createGroqCaller({ apiKey: 'bad', model: 'openai/gpt-oss-120b', fetchImpl, sleep: fakeSleep });
    const b = bundle([timeoutError()]);
    const { verdicts, aiNote } = await analyzeAll([b, b], call);
    assert.equal(aiNote, 'invalid Groq API key');
    assert.ok(verdicts.every((v) => v.source === 'rules'));
  });

  test('reports a non-JSON answer instead of crashing', async () => {
    const { fetchImpl } = fakeGroq([new Response(JSON.stringify({ choices: [{ message: { content: 'not json' } }] }), { status: 200 })]);
    const call = createGroqCaller({ apiKey: 'k', model: 'openai/gpt-oss-120b', fetchImpl, sleep: fakeSleep });
    const { verdict, note } = await call('s', 'u');
    assert.equal(verdict, null);
    assert.match(note ?? '', /not valid JSON/);
  });

  test('parses Groq reset durations', () => {
    assert.equal(parseGroqDuration('7.66s'), 7660);
    assert.equal(parseGroqDuration('2m59.56s'), 179560);
    assert.equal(parseGroqDuration('120ms'), 120);
    assert.equal(parseGroqDuration(null), 0);
  });
});
