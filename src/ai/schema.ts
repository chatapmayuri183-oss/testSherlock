// ─────────────────────────────────────────────────────────────────────────────
// src/ai/schema.ts
// The exact JSON shape the AI must answer with (a Zod schema).
//
// It's used twice:
//   1. Sent to the AI API as "structured output" (Claude, Groq or Gemini), so
//      the API itself makes the model reply in exactly this shape.
//   2. Checked again on our side (safeParse) before we trust the answer.
// ─────────────────────────────────────────────────────────────────────────────

import { z } from 'zod';
import { CATEGORIES } from '../types';

export const AiVerdictSchema = z.object({
  classification: z.enum(CATEGORIES),
  confidence: z.enum(['high', 'medium', 'low']),
  evidenceIds: z.array(z.string()).describe('IDs of the evidence items (e.g. "E3") that prove the classification'),
  rootCause: z.string().describe('1-2 plain sentences explaining why the test failed'),
  recommendedAction: z.string().describe('One concrete next step'),
  severity: z.enum(['Critical', 'High', 'Medium', 'Low', 'None']).describe('Only for REAL_DEFECT; otherwise None'),
  flakyCause: z.string().nullable().describe('For FLAKY only: the likely source of non-determinism; otherwise null'),
  secondaryObservations: z.array(z.string()).describe('Other problems seen in the evidence that did NOT cause this failure'),
});

export type AiVerdict = z.infer<typeof AiVerdictSchema>;

// The same schema as plain JSON Schema, for providers called with `fetch` (Groq, Gemini).
// The "$schema" line is dropped because the APIs don't need it.
export function verdictJsonSchema(): Record<string, unknown> {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(AiVerdictSchema) as Record<string, unknown>;
  return schema;
}
