// ─────────────────────────────────────────────────────────────────────────────
// tests/test-data.ts
// Test data and small helpers shared by the UI and API tests.
// ─────────────────────────────────────────────────────────────────────────────

import type { Page } from '@playwright/test';
import { expect, type LoggedApi } from './fixtures';

// The seeded user from demo-app/data.ts
export const QA_USER = { username: 'qa.tester', password: 'Secret123!', displayName: 'QA Tester' };

// ── UI helpers ──────────────────────────────────────────────────────────────

// Logs in through the real login form (like a user would).
export async function loginViaUi(page: Page, user = QA_USER) {
  await page.goto('/');
  await page.getByLabel('Username').fill(user.username);
  await page.getByLabel('Password').fill(user.password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

// Clicks "Add to cart" on the product card with the given name.
export async function addToCart(page: Page, productName: string) {
  await page.getByTestId('product-card').filter({ hasText: productName }).getByRole('button', { name: 'Add to cart' }).click();
}

// ── API helpers ─────────────────────────────────────────────────────────────

// Logs in through the API and returns the Authorization header.
export async function authHeader(api: LoggedApi): Promise<Record<string, string>> {
  const res = await api.post('/api/login', { data: { username: QA_USER.username, password: QA_USER.password } });
  expect(res.status(), 'login is needed before calling order APIs').toBe(200);
  const { token } = await res.json();
  return { Authorization: `Bearer ${token}` };
}
