// API tests: orders.  (Fault mapping → faults/demo-profile.json)
import { test, expect } from '../fixtures';
import { authHeader } from '../test-data';

test.describe('Orders API', () => {
  test('POST /api/orders calculates the total correctly', async ({ api }) => {
    const auth = await authHeader(api);
    const products: { id: number; price: number }[] = await (await api.get('/api/products')).json();
    const price = (id: number) => products.find((p) => p.id === id)!.price;

    const res = await api.post('/api/orders', {
      headers: auth,
      data: { items: [{ productId: 1, quantity: 2 }, { productId: 2, quantity: 1 }] },
    });
    expect(res.status()).toBe(201);

    const order = await res.json();
    const expectedTotal = Math.round((price(1) * 2 + price(2)) * 100) / 100;
    expect(order.total, 'order total should equal the sum of the line items').toBe(expectedTotal);
  });

  test('POST /api/orders accepts an in-stock product', async ({ api }) => {
    const auth = await authHeader(api);
    const res = await api.post('/api/orders', { headers: auth, data: { items: [{ productId: 3, quantity: 1 }] } });
    expect(res.status()).toBe(201);
  });

  test('GET /api/orders/:id returns the created order', async ({ api }) => {
    const auth = await authHeader(api);
    const created = await api.post('/api/orders', { headers: auth, data: { items: [{ productId: 4, quantity: 1 }] } });
    expect(created.status()).toBe(201);
    const { orderId } = await created.json();

    const res = await api.get(`/api/orders/${orderId}`, { headers: auth });
    expect(res.status()).toBe(200);
    expect((await res.json()).orderId).toBe(orderId);
  });
});
