// ─────────────────────────────────────────────────────────────────────────────
// src/ai/analyzer.ts
// Sends each failed test's evidence to Claude and turns the reply into a
// FinalVerdict (after the guardrail has checked it).
//
// Design choices (good interview talking points):
//   • One Claude call per failed test, not one per run. Each call stays small
//     and focused, and one bad answer can't affect other tests.
//   • Passed tests are never sent to the AI.
//   • Structured output: the API forces Claude to reply in our JSON schema.
//   • If anything goes wrong (no key, API error, bad answer), TestSherlock
//     falls back to the rule engine instead of crashing.
//   • The model is called through a `ModelCaller` function, so unit tests can
//     pass a fake one and test everything without a real API key.
// ─────────────────────────────────────────────────────────────────────────────

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { config } from '../config';
import { rulesOnlyVerdict, runRules } from '../rules/rules';
import type { EvidenceBundle, FinalVerdict, RuleSignal } from '../types';
import { applyGuardrail } from './guardrail';
import { buildUserMessage, SYSTEM_PROMPT } from './prompt';
import { AiVerdictSchema, type AiVerdict } from './schema';

// A function that asks a model for a verdict. Real one below; fakes in unit-tests/.
export type ModelCaller = (system: string, user: string) => Promise<{ verdict: unknown; note?: string }>;

// Thrown when retrying is pointless (e.g. invalid API key) → stop using the AI.
class AiDisabledError extends Error {}

export function createClaudeCaller(): ModelCaller {
  const client = new Anthropic(); // reads ANTHROPIC_API_KEY from the environment (.env)

  return async (system, user) => {
    try {
      const response = await client.beta.messages.parse({
        model: config.model,
        max_tokens: 8000,
        // If the model declines, the API retries on a fallback model automatically.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: config.effort, format: betaZodOutputFormat(AiVerdictSchema) },
        system,
        messages: [{ role: 'user', content: user }],
      });

      if (response.stop_reason === 'refusal') return { verdict: null, note: 'the model declined to answer' };
      if (response.stop_reason === 'max_tokens') return { verdict: null, note: 'the answer was cut off (max_tokens)' };
      return { verdict: response.parsed_output, note: response.parsed_output ? undefined : 'the answer did not match the schema' };
    } catch (error) {
      // Typed SDK errors, most specific first.
      if (error instanceof Anthropic.AuthenticationError) throw new AiDisabledError('invalid API key');
      if (error instanceof Anthropic.PermissionDeniedError) throw new AiDisabledError('API key has no access to this model');
      if (error instanceof Anthropic.NotFoundError) throw new AiDisabledError(`model "${config.model}" not found`);
      if (error instanceof Anthropic.RateLimitError) return { verdict: null, note: 'rate limited by the API' };
      if (error instanceof Anthropic.APIError) return { verdict: null, note: `API error ${error.status ?? ''}`.trim() };
      return { verdict: null, note: (error as Error).message };
    }
  };
}

// Analyses one failed test: rules → Claude → guardrail. Retries once on a bad answer.
export async function analyzeBundle(bundle: EvidenceBundle, signals: RuleSignal[], caller: ModelCaller): Promise<FinalVerdict> {
  const user = buildUserMessage(bundle, signals);
  let lastNote = 'no answer';

  for (let attempt = 1; attempt <= 2; attempt++) {
    const { verdict, note } = await caller(SYSTEM_PROMPT, user);
    const parsed = AiVerdictSchema.safeParse(verdict);
    if (parsed.success) return applyGuardrail(parsed.data as AiVerdict, bundle, signals);
    lastNote = note ?? 'the answer did not match the schema';
  }
  return rulesOnlyVerdict(bundle, signals, `AI answer unusable (${lastNote}); used the rule engine instead.`);
}

// Analyses all failed tests, a few at a time. `caller = null` → rules only.
export async function analyzeAll(
  bundles: EvidenceBundle[],
  caller: ModelCaller | null,
  onDone?: (verdict: FinalVerdict, index: number) => void,
): Promise<{ verdicts: FinalVerdict[]; aiNote: string }> {
  const verdicts: FinalVerdict[] = new Array(bundles.length);
  let disabledReason = caller ? '' : 'AI is off';
  let next = 0;

  async function worker() {
    while (next < bundles.length) {
      const i = next++;
      const bundle = bundles[i];
      const signals = runRules(bundle);

      if (!caller || disabledReason) {
        verdicts[i] = rulesOnlyVerdict(bundle, signals, caller ? `AI stopped (${disabledReason}); used the rule engine.` : undefined);
      } else {
        try {
          verdicts[i] = await analyzeBundle(bundle, signals, caller);
        } catch (error) {
          if (error instanceof AiDisabledError) disabledReason = error.message;
          verdicts[i] = rulesOnlyVerdict(bundle, signals, `AI unavailable (${(error as Error).message}); used the rule engine.`);
        }
      }
      onDone?.(verdicts[i], i);
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, Math.min(config.aiConcurrency, bundles.length)) }, worker));
  return { verdicts, aiNote: disabledReason };
}
