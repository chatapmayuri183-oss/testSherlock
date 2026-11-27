// UI tests: login page.  (Fault mapping for `npm run demo` → faults/demo-profile.json)
import { test, expect } from '../fixtures';
import { QA_USER, loginViaUi } from '../test-data';

test.describe('Login', () => {
  test('valid user can log in and reach the shop', async ({ page }) => {
    await loginViaUi(page);
    await expect(page).toHaveURL(/\/shop$/);
    await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible();
  });

  test('wrong password shows an error message', async ({ page }) => {
    await loginViaUi(page, { ...QA_USER, password: 'wrong-password' });
    await expect(page.getByTestId('login-error')).toHaveText('Invalid username or password');
    await expect(page).toHaveURL(/\/$/);
  });

  test('QA user sees their name after login', async ({ page }) => {
    await loginViaUi(page);
    await expect(page.getByTestId('user-name')).toHaveText(QA_USER.displayName);
  });
});
