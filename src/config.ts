// ─────────────────────────────────────────────────────────────────────────────
// src/config.ts
// All settings in one place. Values come from the .env file (see .env.example)
// or from environment variables. Nothing secret is ever written in code.
// ─────────────────────────────────────────────────────────────────────────────

import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ quiet: true }); // loads .env into process.env (if the file exists)

const ROOT = path.resolve(__dirname, '..');

// ── Which AI provider? ──────────────────────────────────────────────────────
//   groq   = FREE (key from console.groq.com), open-source models
//   claude = paid Anthropic API
// If TESTSHERLOCK_PROVIDER isn't set: use Groq when a Groq key exists, else Claude
// when an Anthropic key exists, else Groq (so the hint points to the free option).
const hasGroqKey = Boolean(process.env.GROQ_API_KEY);
const hasAnthropicKey = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const providerSetting = (process.env.TESTSHERLOCK_PROVIDER ?? '').trim().toLowerCase();
const provider: 'groq' | 'claude' =
  providerSetting === 'claude' || providerSetting === 'groq' ? providerSetting : hasGroqKey ? 'groq' : hasAnthropicKey ? 'claude' : 'groq';
const aiSwitchedOff = (process.env.TESTSHERLOCK_AI ?? 'on').toLowerCase() === 'off';
const hasKey = provider === 'groq' ? hasGroqKey : hasAnthropicKey;

function disabledReason(): string {
  if (aiSwitchedOff) return 'TESTSHERLOCK_AI=off, so running in rules-only mode';
  if (providerSetting && providerSetting !== provider) return `Unknown TESTSHERLOCK_PROVIDER "${providerSetting}" (use groq or claude), so running in rules-only mode`;
  if (!hasKey && provider === 'groq') return 'No GROQ_API_KEY found in .env (free key: console.groq.com), so running in rules-only mode';
  if (!hasKey) return 'No ANTHROPIC_API_KEY found in .env, so running in rules-only mode';
  return '';
}

export const config = {
  root: ROOT,
  // Where TestSherlock writes run.json, history.json, triage-report.json, report.html
  outputDir: path.join(ROOT, 'testsherlock-output'),
  // Which fault profile is active. "none" = healthy run. Set by `npm run demo`.
  faultProfile: process.env.FAULT_PROFILE || 'none',
  faultProfileFile: (name: string) => path.join(ROOT, 'faults', `${name}-profile.json`),

  // ── AI settings ──
  provider,
  aiEnabled: disabledReason() === '',
  aiDisabledReason: disabledReason(),
  model: process.env.TESTSHERLOCK_MODEL || (provider === 'groq' ? 'openai/gpt-oss-120b' : 'claude-opus-5-5'),
  // How hard the model thinks. Low keeps Groq's free token budget for more tests.
  effort: (process.env.TESTSHERLOCK_EFFORT || (provider === 'groq' ? 'low' : 'medium')) as 'low' | 'medium' | 'high',
  // How many failures are analysed at the same time (1 for Groq's free per-minute limits).
  aiConcurrency: provider === 'groq' ? 1 : 3,

  // ── Evidence size limits (keeps the AI input small and focused) ──
  maxBodyChars: Number(process.env.TESTSHERLOCK_MAX_BODY_CHARS || 1200),
  maxSnapshotChars: 2500,
  maxErrorChars: 2500,
  maxNetworkItems: 15,

  // ── Flaky detection ──
  historySize: 20, // how many past runs to remember
};
