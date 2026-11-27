// ─────────────────────────────────────────────────────────────────────────────
// src/evidence/redact.ts
// Removes secrets before evidence is saved or sent to Claude.
//
// Why: evidence leaves your machine when it goes to the AI. Passwords, tokens
// and cookies must never be part of it. This runs twice: when the fixture
// records a request (tests/fixtures.ts) and again when the reporter builds the
// evidence bundle (src/reporter/build-bundle.ts).
// ─────────────────────────────────────────────────────────────────────────────

export const REDACTED = '[REDACTED]';

// Any JSON key whose name matches this is treated as secret.
const SECRET_KEY = /pass(word)?|token|secret|authori[sz]ation|api[-_]?key|cookie|session/i;

// Redacts secret values inside a parsed JSON value (objects/arrays, any depth).
export function redactJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactJson);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] = SECRET_KEY.test(key) && v !== null && typeof v !== 'object' ? REDACTED : redactJson(v);
    }
    return out;
  }
  return value;
}

// Redacts secrets inside any text (a JSON body, an error message, a log line).
export function redactText(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;

  // 1. If the text is JSON, redact it structurally (safest).
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.stringify(redactJson(JSON.parse(trimmed)));
    } catch {
      // not valid JSON (maybe truncated), so fall through to the regex clean-up
    }
  }

  // 2. Otherwise clean up common secret patterns with regexes.
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, `$1${REDACTED}`)
    .replace(/("(?:password|pass|token|secret|api[-_]?key|authorization)"\s*:\s*")[^"]*(")/gi, `$1${REDACTED}$2`)
    .replace(/\btok_[a-f0-9]{8,}\b/gi, REDACTED)
    .replace(/x-demo-[a-z-]+/gi, '[test-header]'); // never leak the fault-injection header
}

// Cuts long text so the evidence stays small and readable.
export function truncate(text: string | undefined, max: number): string | undefined {
  if (text === undefined) return undefined;
  return text.length > max ? `${text.slice(0, max)}… [truncated ${text.length - max} chars]` : text;
}

// Removes the terminal colour codes Playwright puts into error messages.
export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*m/g, '');
}
