// ─────────────────────────────────────────────────────────────────────────────
// src/config.ts
// All settings in one place. Values come from the .env file (see .env.example)
// or from environment variables. Nothing secret is ever written in code.
// ─────────────────────────────────────────────────────────────────────────────

import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ quiet: true }); // loads .env into process.env (if the file exists)

const ROOT = path.resolve(__dirname, '..');

export const config = {
  root: ROOT,
  // Where TestSherlock writes run.json, history.json, triage-report.json, report.html
  outputDir: path.join(ROOT, 'testsherlock-output'),
  // Which fault profile is active. "none" = healthy run. Set by `npm run demo`.
  faultProfile: process.env.FAULT_PROFILE || 'none',
  faultProfileFile: (name: string) => path.join(ROOT, 'faults', `${name}-profile.json`),

  // ── AI settings ──
  // AI runs only if a key is present AND TESTSHERLOCK_AI is not "off".
  aiEnabled:
    (process.env.TESTSHERLOCK_AI ?? 'on').toLowerCase() !== 'off' &&
    Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
  aiDisabledReason: !(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)
    ? 'No ANTHROPIC_API_KEY found in .env, so running in rules-only mode'
    : (process.env.TESTSHERLOCK_AI ?? '').toLowerCase() === 'off'
      ? 'TESTSHERLOCK_AI=off, so running in rules-only mode'
      : '',
  model: process.env.TESTSHERLOCK_MODEL || 'claude-opus-5-5',
  effort: (process.env.TESTSHERLOCK_EFFORT || 'medium') as 'low' | 'medium' | 'high',
  aiConcurrency: 3, // how many failures are analysed at the same time

  // ── Evidence size limits (keeps the AI input small and focused) ──
  maxBodyChars: Number(process.env.TESTSHERLOCK_MAX_BODY_CHARS || 1200),
  maxSnapshotChars: 2500,
  maxErrorChars: 2500,
  maxNetworkItems: 15,

  // ── Flaky detection ──
  historySize: 20, // how many past runs to remember
};
