// ─────────────────────────────────────────────────────────────────────────────
// src/ai/groq.ts
// AI provider #2: Groq. FREE tier, no credit card needed (key: console.groq.com).
// Runs open-source models such as "openai/gpt-oss-120b".
//
// Groq has an OpenAI-compatible REST API, so we call it with plain `fetch`
// (built into Node), so no extra library is needed.
//
// Structured output: we send our Zod schema as a JSON schema with
// strict: true, so the model can ONLY answer in that shape.
//
// Free-tier limits (Groq docs): about 30 requests and 8K tokens per minute.
// To stay under them this caller:
//   1. waits when Groq says "429 Too Many Requests" (using the retry-after header)
//   2. slows down on its own when the remaining tokens for this minute run low
//   3. stops using the AI (rules take over) if the DAILY limit is used up
// ─────────────────────────────────────────────────────────────────────────────

import { z } from 'zod';
import { config } from '../config';
import { AiDisabledError, type ModelCaller } from './model-caller';
import { AiVerdictSchema } from './schema';

export const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

// Models that support strict JSON-schema output on Groq (from Groq's docs).
const STRICT_MODELS = new Set(['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'meta-models/muse-spark-open']);
const MAX_WAIT_SECONDS = 120; // longer than this = daily limit, not worth waiting for
const PACE_BELOW_TOKENS = 3000; // if fewer tokens are left this minute, wait for the reset

export interface GroqOptions {
  apiKey?: string;
  model?: string;
  effort?: 'low' | 'medium' | 'high';
  fetchImpl?: typeof fetch; // unit tests pass a fake
  sleep?: (ms: number) => Promise<void>; // unit tests pass a fake
  log?: (message: string) => void; // the CLI prints waiting messages
  maxRateLimitRetries?: number;
}

// Our Zod schema as plain JSON schema (Groq doesn't need the "$schema" line).
export function groqJsonSchema(): Record<string, unknown> {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(AiVerdictSchema) as Record<string, unknown>;
  return schema;
}

// Groq reset times look like "7.66s", "2m59.56s" or "120ms". Converts to milliseconds.
export function parseGroqDuration(value: string | null): number {
  if (!value) return 0;
  let ms = 0;
  for (const [, num, unit] of value.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    const n = Number(num);
    ms += unit === 'h' ? n * 3_600_000 : unit === 'm' ? n * 60_000 : unit === 's' ? n * 1000 : n;
  }
  return Math.ceil(ms);
}

function errorMessage(text: string): string {
  try {
    return JSON.parse(text)?.error?.message ?? text.slice(0, 200);
  } catch {
    return text.slice(0, 200);
  }
}

export function createGroqCaller(options: GroqOptions = {}): ModelCaller {
  const apiKey = options.apiKey ?? process.env.GROQ_API_KEY ?? '';
  const model = options.model ?? config.model;
  const effort = options.effort ?? config.effort;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const log = options.log ?? (() => undefined);
  const maxRetries = options.maxRateLimitRetries ?? 6;
  const schema = groqJsonSchema();
  const isGptOss = model.startsWith('openai/gpt-oss');
  let notBefore = 0; // timestamp before which we shouldn't call again (pacing)

  return async (system, user) => {
    const body = {
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'triage_verdict', strict: STRICT_MODELS.has(model), schema } },
      max_completion_tokens: 4000,
      // Reasoning models think before answering. Keep it short and don't send the thinking back.
      ...(STRICT_MODELS.has(model) ? { reasoning_effort: effort } : {}),
      ...(isGptOss ? { include_reasoning: false } : {}),
    };

    for (let attempt = 0; ; attempt++) {
      // Pacing: wait if the last response said we're almost out of tokens for this minute.
      const waitMs = notBefore - Date.now();
      if (waitMs > 0) {
        log(`Groq free tier: pausing ${Math.ceil(waitMs / 1000)}s to stay under the per-minute token limit…`);
        await sleep(waitMs);
      }

      let res: Response;
      try {
        res = await fetchImpl(GROQ_URL, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      } catch (error) {
        return { verdict: null, note: `network error: ${(error as Error).message}` };
      }

      // Remember how many tokens are left this minute, for pacing the NEXT call.
      const remaining = Number(res.headers.get('x-ratelimit-remaining-tokens'));
      if (Number.isFinite(remaining) && remaining < PACE_BELOW_TOKENS) {
        notBefore = Date.now() + parseGroqDuration(res.headers.get('x-ratelimit-reset-tokens')) + 250;
      }

      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after')) || 10;
        if (retryAfter > MAX_WAIT_SECONDS) throw new AiDisabledError('Groq free-tier daily limit reached; try again tomorrow');
        if (attempt >= maxRetries) return { verdict: null, note: 'Groq kept rate-limiting the requests' };
        log(`Groq free-tier limit reached; waiting ${retryAfter}s and retrying…`);
        await sleep(retryAfter * 1000 + 250);
        continue;
      }

      const text = await res.text();
      if (res.status === 401) throw new AiDisabledError('invalid Groq API key');
      if (res.status === 403) throw new AiDisabledError('Groq API key is not allowed to use this model');
      if (res.status === 404) throw new AiDisabledError(`Groq model "${model}" not found`);
      if (!res.ok) return { verdict: null, note: `Groq API error ${res.status}: ${errorMessage(text)}` };

      let data: { choices?: { finish_reason?: string; message?: { content?: string } }[] };
      try {
        data = JSON.parse(text);
      } catch {
        return { verdict: null, note: 'Groq returned something that is not JSON' };
      }
      const choice = data.choices?.[0];
      if (choice?.finish_reason === 'length') return { verdict: null, note: 'the answer was cut off (max_completion_tokens)' };
      try {
        return { verdict: JSON.parse(choice?.message?.content ?? '') };
      } catch {
        return { verdict: null, note: 'the answer was not valid JSON' };
      }
    }
  };
}
