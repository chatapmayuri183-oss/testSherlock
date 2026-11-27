// Helpers for the unit tests: build small fake evidence bundles quickly.
import type { EvidenceBundle, EvidenceItem } from '../src/types';

export function item(id: string, partial: Partial<EvidenceItem>): EvidenceItem {
  return { id, kind: 'network', summary: partial.summary ?? `${partial.method ?? 'GET'} ${partial.path ?? '/'}`, ...partial } as EvidenceItem;
}

export function bundle(evidence: EvidenceItem[], overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  return {
    testKey: 'ui › tests/ui/x.spec.ts › sample test',
    title: 'sample test',
    file: 'tests/ui/x.spec.ts',
    line: 1,
    project: 'ui',
    testType: 'ui',
    outcome: 'failed',
    attempts: 2,
    evidence,
    artifacts: {},
    ...overrides,
  };
}

export const timeoutError = (locator = "getByRole('button', { name: 'Place order' })") =>
  item('E1', { kind: 'error', summary: 'TimeoutError: locator.click: Timeout 5000ms exceeded.', detail: `TimeoutError: locator.click: Timeout 5000ms exceeded.\nCall log:\n  - waiting for ${locator}` });

export const assertionError = () =>
  item('E1', { kind: 'error', summary: 'Error: expect(received).toBe(expected)', detail: 'Error: expect(received).toBe(expected)\n\nExpected: 129.97\nReceived: 142.97' });
