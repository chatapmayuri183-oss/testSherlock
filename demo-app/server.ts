// ─────────────────────────────────────────────────────────────────────────────
// demo-app/server.ts
// DemoMart: a tiny online shop that our Playwright tests run against.
//
//   UI pages:   /            → login page
//               /shop        → products, cart, checkout
//   REST API:   POST /api/login, GET /api/products, GET /api/products/:id,
//               POST /api/orders, GET /api/orders/:id, POST /api/analytics/event,
//               GET /api/health
//
// Run it on its own with:  npm run app   → http://localhost:3210
// Playwright starts it automatically (see "webServer" in playwright.config.ts).
//
// Fault injection: if a request carries the header  x-demo-fault: <NAME>
// the server behaves badly on purpose (see demo-app/faults.ts).
// With no header, everything works, so a normal `npm test` run is all green.
// ─────────────────────────────────────────────────────────────────────────────

import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PRODUCTS, USERS, type Product } from './data';
import { activeFaults, type FaultName } from './faults';

const app = express();
app.use(express.json());

const PUBLIC_DIR = path.join(__dirname, 'public');

// ── Fault middleware: read the fault header once per request ────────────────
// res.locals is Express's per-request storage. Routes read the faults from it.
app.use((req: Request, res: Response, next: NextFunction) => {
  res.locals.faults = activeFaults(req.get('x-demo-fault'));
  res.locals.attempt = Number(req.get('x-demo-attempt') ?? 0); // 0 = first try, 1 = first retry
  next();
});

function has(res: Response, fault: FaultName): boolean {
  return (res.locals.faults as Set<FaultName>).has(fault);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const round2 = (n: number) => Math.round(n * 100) / 100;

// FLAKY_LATENCY: slow on the first attempt only, fast when Playwright retries.
async function maybeSlow(res: Response) {
  if (has(res, 'FLAKY_LATENCY') && res.locals.attempt === 0) await sleep(6000);
}

// Returns the product list, with stock changed when OUT_OF_STOCK is active.
function productsFor(res: Response): Product[] {
  return PRODUCTS.map((p) => (has(res, 'OUT_OF_STOCK') && p.id === 3 ? { ...p, stock: 0 } : { ...p }));
}

// ── Simple in-memory login sessions ────────────────────────────────────────
const sessions = new Map<string, string>(); // token → username

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = (req.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const username = sessions.get(token);
  if (!username) {
    res.status(401).json({ error: 'Missing or invalid token', code: 'UNAUTHORIZED' });
    return;
  }
  res.locals.username = username;
  next();
}

// ── API: health check (used by Playwright to know the server is up) ─────────
app.get('/api/health', (_req, res) => {
  const inventoryDown = has(res, 'INVENTORY_DOWN');
  res.json({
    status: inventoryDown ? 'degraded' : 'ok',
    service: 'demomart',
    dependencies: { inventory: inventoryDown ? 'down' : 'up', 'orders-db': 'up' },
  });
});

// ── API: login ─────────────────────────────────────────────────────────────
app.post('/api/login', (req, res) => {
  const { username, password } = req.body ?? {};

  if (has(res, 'LOGIN_500')) {
    res.status(500).json({
      error: 'Internal Server Error',
      detail: "TypeError: Cannot read properties of undefined (reading 'passwordHash') at verifyPassword (auth-service.js:42:18)",
    });
    return;
  }
  if (has(res, 'USER_MISSING') && username === 'qa.tester') {
    res.status(401).json({ error: `User '${username}' not found`, code: 'USER_NOT_FOUND' });
    return;
  }

  const user = USERS.find((u) => u.username === username && u.password === password);
  if (!user) {
    res.status(401).json({ error: 'Invalid username or password', code: 'INVALID_CREDENTIALS' });
    return;
  }

  const token = 'tok_' + crypto.randomBytes(12).toString('hex');
  sessions.set(token, user.username);
  res.json({ token, user: { username: user.username, displayName: user.displayName } });
});

// ── API: product catalogue ─────────────────────────────────────────────────
app.get('/api/products', async (_req, res) => {
  await maybeSlow(res);

  if (has(res, 'INVENTORY_DOWN')) {
    res.status(503).json({
      error: 'Service Unavailable',
      detail: 'inventory-service unreachable: connect ECONNREFUSED 10.0.3.12:8080',
    });
    return;
  }

  const products = productsFor(res);
  if (has(res, 'PRODUCTS_CONTRACT_CHANGED')) {
    // A "new version" of the API wraps the list in an object. The frontend
    // still expects an array, so the page crashes. That's a real defect.
    res.json({ items: products, count: products.length });
    return;
  }
  res.json(products);
});

app.get('/api/products/:id', async (req, res) => {
  await maybeSlow(res);
  const product = productsFor(res).find((p) => p.id === Number(req.params.id));
  if (!product) {
    res.status(404).json({ error: `Product ${req.params.id} not found`, code: 'PRODUCT_NOT_FOUND' });
    return;
  }
  res.json(product);
});

// ── API: orders ────────────────────────────────────────────────────────────
interface OrderLine {
  productId: number;
  name: string;
  price: number;
  quantity: number;
  lineTotal: number;
}
interface Order {
  orderId: number;
  username: string;
  items: OrderLine[];
  total: number;
  currency: 'USD';
  status: 'CONFIRMED';
  createdAt: string;
}
const orders = new Map<number, Order>();
let nextOrderId = 1001;

app.post('/api/orders', requireAuth, (req, res) => {
  const requested: { productId: number; quantity: number }[] = req.body?.items;
  if (!Array.isArray(requested) || requested.length === 0) {
    res.status(400).json({ error: 'Order must contain at least one item', code: 'EMPTY_ORDER' });
    return;
  }

  const catalogue = productsFor(res);
  const lines: OrderLine[] = [];
  for (const item of requested) {
    const product = catalogue.find((p) => p.id === Number(item.productId));
    const quantity = Number(item.quantity);
    if (!product) {
      res.status(404).json({ error: `Product ${item.productId} not found`, code: 'PRODUCT_NOT_FOUND' });
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      res.status(400).json({ error: 'Quantity must be a positive whole number', code: 'BAD_QUANTITY' });
      return;
    }
    if (product.stock < quantity) {
      res.status(409).json({
        error: `Insufficient stock for '${product.name}' (requested ${quantity}, available ${product.stock})`,
        code: 'OUT_OF_STOCK',
      });
      return;
    }
    lines.push({ productId: product.id, name: product.name, price: product.price, quantity, lineTotal: round2(product.price * quantity) });
  }

  let total = round2(lines.reduce((sum, l) => sum + l.lineTotal, 0));
  if (has(res, 'WRONG_TOTAL')) total = round2(total * 1.1); // the bug: 10% added for no reason

  const order: Order = {
    orderId: nextOrderId++,
    username: res.locals.username,
    items: lines,
    total,
    currency: 'USD',
    status: 'CONFIRMED',
    createdAt: new Date().toISOString(),
  };
  orders.set(order.orderId, order);
  res.status(201).json(order);
});

app.get('/api/orders/:id', requireAuth, (req, res) => {
  if (has(res, 'DB_CONNECTION_LOST')) {
    res.status(500).json({
      error: 'Internal Server Error',
      detail: 'SequelizeConnectionRefusedError: connect ECONNREFUSED 10.0.4.21:5432 (orders-db)',
    });
    return;
  }
  const order = orders.get(Number(req.params.id));
  if (!order || order.username !== res.locals.username) {
    res.status(404).json({ error: `Order ${req.params.id} not found`, code: 'ORDER_NOT_FOUND' });
    return;
  }
  res.json(order);
});

// ── API: analytics (fire-and-forget; the page ignores failures) ────────────
app.post('/api/analytics/event', (_req, res) => {
  if (has(res, 'ANALYTICS_DOWN')) {
    res.status(500).json({ error: 'Failed to write analytics event' });
    return;
  }
  res.status(204).end();
});

// ── UI pages ───────────────────────────────────────────────────────────────
app.use('/assets', express.static(PUBLIC_DIR));

app.get('/', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.get('/shop', (_req, res) => {
  let html = fs.readFileSync(path.join(PUBLIC_DIR, 'shop.html'), 'utf8');
  if (has(res, 'BUTTON_RENAMED')) {
    // A UI change renamed the button. Ordering still works, but a test that
    // looks for "Place order" will not find it.
    html = html.replace('data-testid="place-order"', 'data-testid="confirm-purchase"').replace('>Place order<', '>Confirm purchase<');
  }
  res.type('html').send(html);
});

// ── Start the server (only when this file is run directly) ─────────────────
const PORT = Number(process.env.PORT ?? 3210);
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`DemoMart is running at http://localhost:${PORT}`);
  });
}

export default app;
