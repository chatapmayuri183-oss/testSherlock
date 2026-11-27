// ─────────────────────────────────────────────────────────────────────────────
// src/ai/model-caller.ts
// The common "plug" every AI provider fits into.
//
// A ModelCaller takes the system prompt + the user message and returns the
// model's raw answer (or null + a note saying why there's no answer).
// Claude (src/ai/claude.ts), Groq (src/ai/groq.ts) and Gemini (src/ai/gemini.ts)
// all implement it, and unit tests use a fake one. The rest of TestSherlock doesn't care which is used.
// ─────────────────────────────────────────────────────────────────────────────

export type ModelCaller = (system: string, user: string) => Promise<{ verdict: unknown; note?: string }>;

// Thrown when retrying is pointless (invalid key, unknown model, daily limit
// used up). The analyzer then stops calling the AI for the rest of the run.
export class AiDisabledError extends Error {}
