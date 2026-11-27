// ─────────────────────────────────────────────────────────────────────────────
// demo-app/faults.ts
// The "fault catalogue": fake bugs the demo app can switch on.
//
// How a fault gets switched on:
//   the test fixture (tests/fixtures.ts) sends a header   x-demo-fault: LOGIN_500
//   and the server (demo-app/server.ts) changes its behaviour for that request.
//
// Because we KNOW which fault caused each failure, we can measure whether
// TestSherlock classified it correctly (see src/eval/score.ts).
// The expected answer for each test lives in faults/demo-profile.json.
// ─────────────────────────────────────────────────────────────────────────────

export const FAULTS = {
  // REAL_DEFECT: the login API crashes with a server error
  LOGIN_500: 'POST /api/login returns HTTP 500 (crash in the auth code)',
  // REAL_DEFECT: the order API adds 10% to the total by mistake
  WRONG_TOTAL: 'POST /api/orders returns a total that does not match the items',
  // REAL_DEFECT: the products API changes its response shape and breaks the page
  PRODUCTS_CONTRACT_CHANGED: 'GET /api/products returns { items: [...] } instead of an array',
  // AUTOMATION_ISSUE: the "Place order" button is renamed; the feature still works
  BUTTON_RENAMED: 'Shop page renames "Place order" to "Confirm purchase"',
  // Noise: the analytics call fails. It is NOT the reason the test fails.
  ANALYTICS_DOWN: 'POST /api/analytics/event returns HTTP 500 (red herring)',
  // TEST_DATA_ISSUE: the seeded QA user no longer exists
  USER_MISSING: 'POST /api/login says the QA user does not exist',
  // TEST_DATA_ISSUE: the USB-C Hub has no stock left
  OUT_OF_STOCK: 'USB-C Hub stock is 0, so ordering it returns HTTP 409',
  // ENVIRONMENT_ISSUE: the inventory service the API depends on is down
  INVENTORY_DOWN: 'GET /api/products returns HTTP 503 (inventory service unreachable)',
  // ENVIRONMENT_ISSUE: the orders database cannot be reached
  DB_CONNECTION_LOST: 'GET /api/orders/:id returns HTTP 500 caused by a refused database connection',
  // FLAKY: product requests are slow on the first attempt only
  FLAKY_LATENCY: 'Product requests take 6 s on the first attempt, then are fast on retry',
} as const;

export type FaultName = keyof typeof FAULTS;

// Reads the fault header from a request and returns the list of active faults.
export function activeFaults(headerValue: string | undefined): Set<FaultName> {
  const names = (headerValue ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is FaultName => s in FAULTS);
  return new Set(names);
}
