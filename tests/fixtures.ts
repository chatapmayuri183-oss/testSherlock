// ─────────────────────────────────────────────────────────────────────────────
// tests/fixtures.ts
// The "evidence recorder". Every test imports `test` and `expect` from HERE
// (not directly from @playwright/test) so evidence is captured automatically.
//
// What it does for every test:
//   1. faultHeaders: if FAULT_PROFILE=demo, looks up the test title in
//      faults/demo-profile.json and sends  x-demo-fault  to the demo app.
//   2. page (UI tests): listens to the browser and records network calls,
//      console errors, uncaught JS errors, and (on failure) an ARIA snapshot.
//   3. api (API tests): a wrapper around Playwright's request client that
//      records every request + response.
//   4. evidence: at the end of a FAILED test, attaches everything as JSON.
//      The reporter (src/reporter/evidence-reporter.ts) picks it up from there.
// ─────────────────────────────────────────────────────────────────────────────

import { test as base, expect, type APIRequestContext, type APIResponse, type Request } from '@playwright/test';
import fs from 'node:fs';
import { config } from '../src/config';
import { redactText, stripAnsi, truncate } from '../src/evidence/redact';
import { EVIDENCE_ATTACHMENT, type EvidenceLog } from '../src/types';

// ── Fault profile lookup ────────────────────────────────────────────────────
interface FaultProfile {
  tests: Record<string, { faults: string[]; expected: string }>;
}

const profile: FaultProfile | null =
  config.faultProfile === 'none' ? null : JSON.parse(fs.readFileSync(config.faultProfileFile(config.faultProfile), 'utf8'));

function faultsForTest(title: string): string[] {
  return profile?.tests[title]?.faults ?? [];
}

// Makes text safe and short before it is stored as evidence.
const clean = (text: string | undefined) => truncate(redactText(text), config.maxBodyChars);
const pathOf = (url: string) => {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
};

// ── Evidence recorder: one per test ─────────────────────────────────────────
export class EvidenceRecorder {
  readonly log: EvidenceLog = { network: [], api: [], console: [], pageErrors: [] };
  private readonly startedAt = Date.now();
  private readonly work: Promise<unknown>[] = [];

  sinceStart(): number {
    return Date.now() - this.startedAt;
  }
  // Some evidence (like reading a response body) is async; we wait for it at the end.
  track(task: Promise<unknown>) {
    this.work.push(task.catch(() => undefined));
  }
  async flush() {
    await Promise.allSettled(this.work);
  }
}

// ── API client that records every call ──────────────────────────────────────
type RequestOptions = NonNullable<Parameters<APIRequestContext['fetch']>[1]>;

export class LoggedApi {
  constructor(
    private readonly ctx: APIRequestContext,
    private readonly evidence: EvidenceRecorder,
  ) {}

  get(path: string, options?: RequestOptions) {
    return this.send('GET', path, options);
  }
  post(path: string, options?: RequestOptions) {
    return this.send('POST', path, options);
  }

  private async send(method: string, path: string, options: RequestOptions = {}): Promise<APIResponse> {
    const startedAtMs = this.evidence.sinceStart();
    const requestBody =
      options.data === undefined ? undefined : clean(typeof options.data === 'string' ? options.data : JSON.stringify(options.data));
    try {
      const res = await this.ctx.fetch(path, { ...options, method });
      const text = await res.text().catch(() => '');
      this.evidence.log.api.push({
        method,
        path,
        status: res.status(),
        durationMs: this.evidence.sinceStart() - startedAtMs,
        startedAtMs,
        requestBody,
        responseBody: clean(text),
      });
      return res;
    } catch (error) {
      // e.g. "Timeout 3000ms exceeded" or "connect ECONNREFUSED"
      this.evidence.log.api.push({
        method,
        path,
        status: null,
        durationMs: this.evidence.sinceStart() - startedAtMs,
        startedAtMs,
        requestBody,
        error: clean(stripAnsi(String((error as Error).message)).split('\n')[0]),
      });
      throw error;
    }
  }
}

// ── The fixtures ────────────────────────────────────────────────────────────
type TestSherlockFixtures = {
  faultHeaders: Record<string, string>;
  evidence: EvidenceRecorder;
  api: LoggedApi;
};

export const test = base.extend<TestSherlockFixtures>({
  // 1. Which fake bugs to switch on for this test (empty in a healthy run).
  faultHeaders: async ({}, use, testInfo) => {
    const faults = faultsForTest(testInfo.title);
    await use(faults.length ? { 'x-demo-fault': faults.join(','), 'x-demo-attempt': String(testInfo.retry) } : {});
  },

  // 4. Created for EVERY test (auto: true). Attaches the evidence if the test failed.
  evidence: [
    async ({}, use, testInfo) => {
      const recorder = new EvidenceRecorder();
      await use(recorder);
      await recorder.flush();
      if (testInfo.status !== testInfo.expectedStatus) {
        await testInfo.attach(EVIDENCE_ATTACHMENT, {
          body: JSON.stringify(recorder.log, null, 2),
          contentType: 'application/json',
        });
      }
    },
    { auto: true },
  ],

  // 2. UI tests: wrap the normal `page` and listen to everything it does.
  page: async ({ page, evidence, faultHeaders }, use, testInfo) => {
    if (Object.keys(faultHeaders).length) await page.context().setExtraHTTPHeaders(faultHeaders);

    const inFlight = new Map<Request, number>(); // request → when it started
    const interesting = (r: Request) => ['document', 'fetch', 'xhr'].includes(r.resourceType());

    page.on('request', (req) => {
      if (interesting(req)) inFlight.set(req, evidence.sinceStart());
    });

    page.on('requestfinished', (req) => {
      const startedAtMs = inFlight.get(req);
      if (startedAtMs === undefined) return;
      inFlight.delete(req);
      const durationMs = evidence.sinceStart() - startedAtMs;
      evidence.track(
        (async () => {
          const res = await req.response();
          const isApi = pathOf(req.url()).startsWith('/api/');
          const body = isApi && res ? await res.text().catch(() => undefined) : undefined;
          evidence.log.network.push({
            method: req.method(),
            path: pathOf(req.url()),
            resourceType: req.resourceType(),
            status: res?.status() ?? null,
            durationMs,
            startedAtMs,
            requestBody: clean(req.postData() ?? undefined),
            responseBody: clean(body),
          });
        })(),
      );
    });

    page.on('requestfailed', (req) => {
      const startedAtMs = inFlight.get(req);
      if (startedAtMs === undefined) return;
      inFlight.delete(req);
      evidence.log.network.push({
        method: req.method(),
        path: pathOf(req.url()),
        resourceType: req.resourceType(),
        status: null,
        durationMs: evidence.sinceStart() - startedAtMs,
        startedAtMs,
        failure: req.failure()?.errorText ?? 'request failed',
      });
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        evidence.log.console.push({ type: msg.type(), text: clean(msg.text()) ?? '' });
      }
    });

    page.on('pageerror', (err) => {
      evidence.log.pageErrors.push({ message: err.message, stack: err.stack?.split('\n').slice(0, 4).join('\n') });
    });

    await use(page); // ← the test runs here

    // After the test: if it failed, record what was still loading + what was on screen.
    if (testInfo.status !== testInfo.expectedStatus) {
      for (const [req, startedAtMs] of inFlight) {
        evidence.log.network.push({
          method: req.method(),
          path: pathOf(req.url()),
          resourceType: req.resourceType(),
          status: null,
          durationMs: evidence.sinceStart() - startedAtMs,
          startedAtMs,
          pending: true,
        });
      }
      try {
        evidence.log.pageSnapshot = await page.locator('body').ariaSnapshot({ timeout: 2000 });
        evidence.log.pageUrl = pathOf(page.url());
      } catch {
        // page may already be closed. That's fine, it's just less evidence.
      }
    }
  },

  // 3. API tests: a request client that records every call.
  api: async ({ playwright, baseURL, evidence, faultHeaders }, use) => {
    const ctx = await playwright.request.newContext({ baseURL, extraHTTPHeaders: faultHeaders });
    await use(new LoggedApi(ctx, evidence));
    await ctx.dispose();
  },
});

export { expect };
