// API tests: product catalogue + health.  (Fault mapping → faults/demo-profile.json)
import { test, expect } from '../fixtures';

test.describe('Products API', () => {
  test('GET /api/products returns the catalogue', async ({ api }) => {
    const res = await api.get('/api/products');
    expect(res.status()).toBe(200);
    expect(await res.json()).toHaveLength(5);
  });

  test('GET /api/products matches the response contract', async ({ api }) => {
    const res = await api.get('/api/products');
    expect(res.status()).toBe(200);
    const body = await res.json();
    // Contract: the body is an ARRAY of { id, name, price, stock }
    expect(Array.isArray(body), 'response body should be an array of products').toBe(true);
    for (const product of body) {
      expect(product).toEqual({
        id: expect.any(Number),
        name: expect.any(String),
        price: expect.any(Number),
        stock: expect.any(Number),
      });
    }
  });

  test('GET /api/products/:id responds within the timeout', async ({ api }) => {
    const res = await api.get('/api/products/1', { timeout: 3000 });
    expect(res.status()).toBe(200);
    expect((await res.json()).name).toBe('Wireless Mouse');
  });

  test('GET /api/health reports all dependencies up', async ({ api }) => {
    const res = await api.get('/api/health');
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok', dependencies: { inventory: 'up', 'orders-db': 'up' } });
  });
});
