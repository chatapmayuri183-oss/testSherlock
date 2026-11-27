// UI tests: product catalogue and cart.  (Fault mapping → faults/demo-profile.json)
import { test, expect } from '../fixtures';
import { addToCart, loginViaUi } from '../test-data';

test.describe('Shop', () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUi(page);
    await expect(page).toHaveURL(/\/shop$/);
  });

  test('product catalogue lists all products', async ({ page }) => {
    await expect(page.getByTestId('product-card')).toHaveCount(5);
  });

  test('product cards show name and price', async ({ page }) => {
    const mouse = page.getByTestId('product-card').filter({ hasText: 'Wireless Mouse' });
    await expect(mouse.getByTestId('product-name')).toHaveText('Wireless Mouse');
    await expect(mouse.getByTestId('product-price')).toHaveText('$24.99');
  });

  test('user can add a product to the cart', async ({ page }) => {
    await addToCart(page, 'Wireless Mouse');
    await expect(page.getByTestId('cart-count')).toHaveText('1');
    await expect(page.getByTestId('cart-total')).toHaveText('$24.99');
  });

  test('cart badge counts added items', async ({ page }) => {
    await addToCart(page, 'Wireless Mouse');
    await addToCart(page, 'Wireless Mouse');
    await addToCart(page, 'Laptop Stand');
    await expect(page.getByTestId('cart-count')).toHaveText('3');
  });
});
