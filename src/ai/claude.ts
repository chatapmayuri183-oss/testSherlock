// ─────────────────────────────────────────────────────────────────────────────
// src/ai/claude.ts
// AI provider #1: Claude (Anthropic API, paid). Used when TESTSHERLOCK_PROVIDER=claude.
//
// Uses the official SDK with "structured output": the API forces Claude to
// answer in our Zod schema (src/ai/schema.ts) and parses it for us.
// ─────────────────────────────────────────────────────────────────────────────

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { config } from '../config';
import { AiDisabledError, type ModelCaller } from './model-caller';
import { AiVerdictSchema } from './schema';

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
      if (error instanceof Anthropic.AuthenticationError) throw new AiDisabledError('invalid Anthropic API key');
      if (error instanceof Anthropic.PermissionDeniedError) throw new AiDisabledError('API key has no access to this model');
      if (error instanceof Anthropic.NotFoundError) throw new AiDisabledError(`model "${config.model}" not found`);
      if (error instanceof Anthropic.RateLimitError) return { verdict: null, note: 'rate limited by the API' };
      if (error instanceof Anthropic.APIError) return { verdict: null, note: `API error ${error.status ?? ''}`.trim() };
      return { verdict: null, note: (error as Error).message };
    }
  };
}
