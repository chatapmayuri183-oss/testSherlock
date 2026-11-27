// ─────────────────────────────────────────────────────────────────────────────
// src/ai/providers.ts
// Picks the AI provider from the settings (src/config.ts / .env):
//   TESTSHERLOCK_PROVIDER=groq   → free Groq API  (needs GROQ_API_KEY)
//   TESTSHERLOCK_PROVIDER=claude → Claude API     (needs ANTHROPIC_API_KEY)
// Returns null when the AI is off. TestSherlock then uses the rule engine only.
// ─────────────────────────────────────────────────────────────────────────────

import { config } from '../config';
import { createClaudeCaller } from './claude';
import { createGroqCaller } from './groq';
import type { ModelCaller } from './model-caller';

export function createModelCaller(log?: (message: string) => void): ModelCaller | null {
  if (!config.aiEnabled) return null;
  return config.provider === 'groq' ? createGroqCaller({ log }) : createClaudeCaller();
}
