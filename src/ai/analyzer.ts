// ─────────────────────────────────────────────────────────────────────────────
// src/ai/analyzer.ts
// Sends each failed test's evidence to the AI and turns the reply into a
// FinalVerdict (after the guardrail has checked it).
//
// The AI itself is "pluggable": src/ai/providers.ts picks Groq (free),
// Gemini (free tier) or Claude (paid). This file only sees a `ModelCaller` function, so unit tests
// can pass a fake one and test everything without an API key.
//
// Design choices (good interview talking points):
//   • One AI call per failed test, not one per run. Each call stays small
//     and focused, and one bad answer can't affect other tests.
//   • Passed tests are never sent to the AI.
//   • Structured output: the provider forces the model to reply in our JSON schema.
//   • If anything goes wrong (no key, API error, bad answer, limit reached),
//     TestSherlock falls back to the rule engine instead of crashing.
// ─────────────────────────────────────────────────────────────────────────────

import { config } from '../config';
import { rulesOnlyVerdict, runRules } from '../rules/rules';
import type { EvidenceBundle, FinalVerdict, RuleSignal } from '../types';
import { applyGuardrail } from './guardrail';
import { AiDisabledError, type ModelCaller } from './model-caller';
import { buildUserMessage, SYSTEM_PROMPT } from './prompt';
import { AiVerdictSchema, type AiVerdict } from './schema';

export type { ModelCaller } from './model-caller';

// Analyses one failed test: rules → AI → guardrail. Retries once on a bad answer.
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
  return { verdicts, aiNote: caller ? disabledReason : '' };
}
