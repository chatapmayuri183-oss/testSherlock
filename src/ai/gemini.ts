// ─────────────────────────────────────────────────────────────────────────────
// src/ai/gemini.ts
// AI provider #3: Google Gemini. FREE tier with a Google account, no credit card
// (key: aistudio.google.com → API Keys). Default model: gemini-3.5-flash-lite.
//
// We call Gemini's REST API (models/{model}:generateContent) with plain `fetch`,
// the same way as Groq, so no extra library is needed.
//
// Structured output: our Zod schema is sent as a JSON schema
// (generationConfig.responseJsonSchema), so the answer comes back in that shape.
//
// Free-tier limits are per Google Cloud project and much smaller than paid ones.
// To stay inside them this caller:
//   1. leaves a short gap between calls (default 4.5 s, about 13 calls a minute)
//   2. waits and retries on HTTP 429, using Google's "retryDelay" hint if given
//   3. stops using the AI (rules take over) when the DAILY quota is used up
//   4. retries a couple of times when Gemini is briefly overloaded (500/503)
//
// Note: on the free tier Google may use prompts to improve its products.
// TestSherlock only sends evidence from the DemoMart demo app, never real data.
// ─────────────────────────────────────────────────────────────────────────────

import { config } from '../config';
import { AiDisabledError, type ModelCaller } from './model-caller';
import { verdictJsonSchema } from './schema';

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
export const geminiUrl = (model: string) => `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent`;

const MAX_WAIT_SECONDS = 120; // longer than this = not worth waiting for
const MAX_SERVER_ERROR_RETRIES = 2;
const THINKING_LEVEL = { low: 'LOW', medium: 'MEDIUM', high: 'HIGH' } as const;

export interface GeminiOptions {
  apiKey?: string;
  model?: string;
  effort?: 'low' | 'medium' | 'high';
  fetchImpl?: typeof fetch; // unit tests pass a fake
  sleep?: (ms: number) => Promise<void>; // unit tests pass a fake
  log?: (message: string) => void; // the CLI prints waiting messages
  maxRateLimitRetries?: number;
  minIntervalMs?: number; // smallest gap between two calls
}

// ── Reading Google's error answers ──
// Example (invalid key): {"error":{"code":400,"message":"API key not valid...","status":"INVALID_ARGUMENT",
//   "details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID"}]}}
interface GoogleErrorBody {
  error?: {
    code?: number | string;
    message?: string;
    status?: string;
    details?: { '@type'?: string; reason?: string; retryDelay?: string; violations?: { quotaId?: string; quotaMetric?: string }[] }[];
  };
}

export interface GoogleErrorInfo {
  message: string;
  retryDelaySeconds: number | null; // from RetryInfo, e.g. "37s" → 37
  isDailyQuota: boolean; // the per-DAY limit is used up (waiting a minute won't help)
  hasNoFreeQuota: boolean; // "limit: 0" = this model isn't on the free tier for this key
  isInvalidKey: boolean;
}

export function parseGoogleError(text: string): GoogleErrorInfo {
  let error: GoogleErrorBody['error'];
  try {
    error = (JSON.parse(text) as GoogleErrorBody).error;
  } catch {
    // not JSON: fall back to the raw text below
  }
  const details = error?.details ?? [];
  const message = error?.message ?? text.slice(0, 200);
  const code = String(error?.code ?? '');
  const retryDelay = details.find((d) => d['@type']?.endsWith('RetryInfo'))?.retryDelay;
  const quotaIds = details
    .flatMap((d) => d.violations ?? [])
    .map((v) => `${v.quotaId ?? ''} ${v.quotaMetric ?? ''}`)
    .join(' ');
  const reasons = details.map((d) => d.reason ?? '').join(' ');

  return {
    message,
    retryDelaySeconds: retryDelay ? Number.parseFloat(retryDelay) : null,
    isDailyQuota: /PerDay/i.test(quotaIds) || code === 'quota_exceeded' || /daily quota|per day/i.test(message),
    hasNoFreeQuota: /\blimit: 0\b/.test(message),
    isInvalidKey: reasons.includes('API_KEY_INVALID') || code === 'authentication' || /API key not valid/i.test(message),
  };
}

interface GeminiResponse {
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  promptFeedback?: { blockReason?: string };
}

export function createGeminiCaller(options: GeminiOptions = {}): ModelCaller {
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY ?? '';
  const model = (options.model ?? config.model).replace(/^models\//, '');
  const effort = options.effort ?? config.effort;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const log = options.log ?? (() => undefined);
  const maxRetries = options.maxRateLimitRetries ?? 5;
  const minIntervalMs = options.minIntervalMs ?? 4500;
  const schema = verdictJsonSchema();
  // thinkingLevel is for Gemini 3 and newer; older models reject it.
  const supportsThinkingLevel = !/^gemini-[12]\./.test(model);
  let lastCallAt = 0;

  return async (system, user) => {
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: schema,
        maxOutputTokens: 8192, // thinking counts too, so leave room
        ...(supportsThinkingLevel ? { thinkingConfig: { thinkingLevel: THINKING_LEVEL[effort] } } : {}),
      },
    };

    let serverErrors = 0;
    for (let attempt = 0; ; attempt++) {
      // Pacing: keep a small gap between calls so we don't hit the per-minute limit.
      const gap = lastCallAt + minIntervalMs - Date.now();
      if (gap > 0) await sleep(gap);
      lastCallAt = Date.now();

      let res: Response;
      try {
        res = await fetchImpl(geminiUrl(model), {
          method: 'POST',
          // The key goes in a header, never in the URL (URLs end up in logs).
          headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      } catch (error) {
        return { verdict: null, note: `network error: ${(error as Error).message}` };
      }
      const text = await res.text();

      // ── Rate limit (429) or Gemini overloaded (5xx): wait and try again ──
      if (res.status === 429 || res.status >= 500) {
        const info = parseGoogleError(text);
        if (res.status === 429 && info.isDailyQuota) {
          throw new AiDisabledError('Gemini free-tier daily quota used up; it resets at midnight Pacific time');
        }
        if (res.status === 429 && info.hasNoFreeQuota) {
          throw new AiDisabledError(`model "${model}" has no free-tier quota for this key; try TESTSHERLOCK_MODEL=gemini-3.5-flash-lite`);
        }
        const tooMany = res.status === 429 ? attempt >= maxRetries : ++serverErrors > MAX_SERVER_ERROR_RETRIES;
        if (tooMany) {
          return { verdict: null, note: res.status === 429 ? 'Gemini kept rate-limiting the requests' : `Gemini API error ${res.status}: ${info.message}` };
        }
        const waitSeconds = info.retryDelaySeconds ?? Math.min(5 * 2 ** attempt, 60); // 5s, 10s, 20s, 40s, 60s
        if (waitSeconds > MAX_WAIT_SECONDS) throw new AiDisabledError('Gemini free-tier limit reached; try again later');
        log(
          res.status === 429
            ? `Gemini free-tier limit reached; waiting ${Math.ceil(waitSeconds)}s and retrying…`
            : `Gemini is busy (HTTP ${res.status}); waiting ${Math.ceil(waitSeconds)}s and retrying…`,
        );
        await sleep(Math.ceil(waitSeconds * 1000) + 250);
        continue;
      }

      // ── Errors where retrying won't help ──
      if (!res.ok) {
        const info = parseGoogleError(text);
        if (info.isInvalidKey || res.status === 401) throw new AiDisabledError('invalid Gemini API key');
        if (res.status === 403) throw new AiDisabledError(`Gemini API key not allowed: ${info.message}`);
        if (res.status === 404) throw new AiDisabledError(`Gemini model "${model}" not found`);
        return { verdict: null, note: `Gemini API error ${res.status}: ${info.message}` };
      }

      // ── Success: the JSON answer is in the text parts (thinking parts are skipped) ──
      let data: GeminiResponse;
      try {
        data = JSON.parse(text);
      } catch {
        return { verdict: null, note: 'Gemini returned something that is not JSON' };
      }
      const candidate = data.candidates?.[0];
      if (!candidate) {
        const blocked = data.promptFeedback?.blockReason;
        return { verdict: null, note: blocked ? `Gemini blocked the prompt (${blocked})` : 'Gemini gave no answer' };
      }
      if (candidate.finishReason === 'MAX_TOKENS') return { verdict: null, note: 'the answer was cut off (maxOutputTokens)' };
      if (candidate.finishReason && candidate.finishReason !== 'STOP') {
        return { verdict: null, note: `Gemini stopped early (${candidate.finishReason})` };
      }
      const answer = (candidate.content?.parts ?? [])
        .filter((part) => !part.thought && typeof part.text === 'string')
        .map((part) => part.text)
        .join('');
      try {
        return { verdict: JSON.parse(answer) };
      } catch {
        return { verdict: null, note: 'the answer was not valid JSON' };
      }
    }
  };
}
