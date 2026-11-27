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
//   gemini = FREE tier (key from aistudio.google.com), Google's Gemini models
//   claude = paid Anthropic API
// If TESTSHERLOCK_PROVIDER is empty, the first provider that has a key is used
// (Groq, then Gemini, then Claude). No key at all = rules-only mode.
export const PROVIDERS = ['groq', 'gemini', 'claude'] as const;
export type Provider = (typeof PROVIDERS)[number];

const DEFAULT_MODEL: Record<Provider, string> = {
  groq: 'openai/gpt-oss-120b',
  gemini: 'gemini-3.5-flash-lite',
  claude: 'claude-opus-5-5',
};

const MISSING_KEY: Record<Provider, string> = {
  groq: 'No GROQ_API_KEY found in .env (free key: console.groq.com)',
  gemini: 'No GEMINI_API_KEY found in .env (free key: aistudio.google.com)',
  claude: 'No ANTHROPIC_API_KEY found in .env',
};

// Works out the provider and whether the AI can run. Exported for unit tests.
export function resolveProvider(env: NodeJS.ProcessEnv): { provider: Provider; disabledReason: string } {
  const hasKey: Record<Provider, boolean> = {
    groq: Boolean(env.GROQ_API_KEY),
    gemini: Boolean(env.GEMINI_API_KEY),
    claude: Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN),
  };
  const setting = (env.TESTSHERLOCK_PROVIDER ?? '').trim().toLowerCase();
  const known = (PROVIDERS as readonly string[]).includes(setting);
  const provider: Provider = known ? (setting as Provider) : (PROVIDERS.find((p) => hasKey[p]) ?? 'groq');

  let disabledReason = '';
  if ((env.TESTSHERLOCK_AI ?? 'on').toLowerCase() === 'off') disabledReason = 'TESTSHERLOCK_AI=off';
  else if (setting && !known) disabledReason = `Unknown TESTSHERLOCK_PROVIDER "${setting}" (use groq, gemini or claude)`;
  else if (!setting && !Object.values(hasKey).some(Boolean)) disabledReason = 'No AI key in .env (free: GROQ_API_KEY or GEMINI_API_KEY)';
  else if (!hasKey[provider]) disabledReason = MISSING_KEY[provider];
  return { provider, disabledReason: disabledReason && `${disabledReason}, so running in rules-only mode` };
}

const { provider, disabledReason } = resolveProvider(process.env);
const isFreeTier = provider !== 'claude';

export const config = {
  root: ROOT,
  // Where TestSherlock writes run.json, history.json, triage-report.json, report.html
  outputDir: path.join(ROOT, 'testsherlock-output'),
  // Which fault profile is active. "none" = healthy run. Set by `npm run demo`.
  faultProfile: process.env.FAULT_PROFILE || 'none',
  faultProfileFile: (name: string) => path.join(ROOT, 'faults', `${name}-profile.json`),

  // ── AI settings ──
  provider,
  aiEnabled: disabledReason === '',
  aiDisabledReason: disabledReason,
  model: process.env.TESTSHERLOCK_MODEL || DEFAULT_MODEL[provider],
  // How hard the model thinks. Low keeps the free token budgets for more tests.
  effort: (process.env.TESTSHERLOCK_EFFORT || (isFreeTier ? 'low' : 'medium')) as 'low' | 'medium' | 'high',
  // How many failures are analysed at the same time (1 for the free tiers' per-minute limits).
  aiConcurrency: isFreeTier ? 1 : 3,

  // ── Evidence size limits (keeps the AI input small and focused) ──
  maxBodyChars: Number(process.env.TESTSHERLOCK_MAX_BODY_CHARS || 1200),
  maxSnapshotChars: 2500,
  maxErrorChars: 2500,
  maxNetworkItems: 15,

  // ── Flaky detection ──
  historySize: 20, // how many past runs to remember
};
