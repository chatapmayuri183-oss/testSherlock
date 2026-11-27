// UI tests: placing an order.  (Fault mapping → faults/demo-profile.json)
import { test, expect } from '../fixtures';
import { addToCart, loginViaUi } from '../test-data';

test.describe('Checkout', () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUi(page);
    await expect(page).toHaveURL(/\/shop$/);
  });

  test('user can place an order', async ({ page }) => {
    await addToCart(page, 'Wireless Mouse');
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByTestId('order-confirmation')).toBeVisible();
  });

  test('order confirmation shows an order number', async ({ page }) => {
    await addToCart(page, 'Laptop Stand');
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByTestId('order-number')).toHaveText(/^#\d+$/);
  });

  test('order total matches the cart total', async ({ page }) => {
    await addToCart(page, 'Wireless Mouse');
    await addToCart(page, 'Mechanical Keyboard');
    // Read the total the user saw in the cart, then compare it with what was charged.
    const cartTotal = (await page.getByTestId('cart-total').textContent())?.trim() ?? '';
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByTestId('order-total')).toHaveText(cartTotal);
  });
});
