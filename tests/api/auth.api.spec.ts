// API tests: POST /api/login.  (Fault mapping → faults/demo-profile.json)
import { test, expect } from '../fixtures';
import { QA_USER } from '../test-data';

test.describe('Auth API', () => {
  test('POST /api/login returns a token for valid credentials', async ({ api }) => {
    const res = await api.post('/api/login', { data: { username: QA_USER.username, password: QA_USER.password } });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.token).toMatch(/^tok_/);
  });

  test('POST /api/login rejects a wrong password', async ({ api }) => {
    const res = await api.post('/api/login', { data: { username: QA_USER.username, password: 'nope' } });
    expect(res.status()).toBe(401);
    expect((await res.json()).code).toBe('INVALID_CREDENTIALS');
  });

  test('POST /api/login works for the seeded QA user', async ({ api }) => {
    const res = await api.post('/api/login', { data: { username: QA_USER.username, password: QA_USER.password } });
    expect(res.status()).toBe(200);
    expect((await res.json()).user).toEqual({ username: QA_USER.username, displayName: QA_USER.displayName });
  });
});
