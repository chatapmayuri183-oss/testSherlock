// ─────────────────────────────────────────────────────────────────────────────
// demo-app/public/app.js
// Frontend code for DemoMart (plain browser JavaScript, no framework).
// Runs on both pages: it checks which page it is on and starts the right part.
// ─────────────────────────────────────────────────────────────────────────────

const TOKEN_KEY = 'demomart.token';
const USER_KEY = 'demomart.user';

const $ = (testId) => document.querySelector(`[data-testid="${testId}"]`);
const money = (n) => `$${Number(n).toFixed(2)}`;

// Small wrapper around fetch that adds JSON + the login token.
function api(path, options = {}) {
  const token = localStorage.getItem(TOKEN_KEY);
  return fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}

if (document.getElementById('login-form')) initLogin();
if (document.getElementById('shop')) initShop();

// ── Login page ──────────────────────────────────────────────────────────────
function initLogin() {
  const form = document.getElementById('login-form');
  const errorBox = $('login-error');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.hidden = true;

    const res = await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({ username: form.username.value, password: form.password.value }),
    });
    const body = await res.json().catch(() => ({}));

    if (!res.ok) {
      errorBox.textContent =
        res.status >= 500 ? `Something went wrong on our side (HTTP ${res.status}). Please try again.` : body.error || 'Login failed';
      errorBox.hidden = false;
      return;
    }

    localStorage.setItem(TOKEN_KEY, body.token);
    localStorage.setItem(USER_KEY, body.user.displayName);
    window.location.href = '/shop';
  });
}

// ── Shop page ───────────────────────────────────────────────────────────────
const cart = []; // { productId, name, price, quantity }

function initShop() {
  if (!localStorage.getItem(TOKEN_KEY)) {
    window.location.href = '/';
    return;
  }
  $('user-name').textContent = localStorage.getItem(USER_KEY) || '';
  document.getElementById('logout').addEventListener('click', () => {
    localStorage.clear();
    window.location.href = '/';
  });
  document.getElementById('place-order').addEventListener('click', placeOrder);

  sendAnalytics('page_view');
  loadProducts(); // not awaited on purpose: if it crashes, the browser reports an uncaught error
}

// Fire-and-forget analytics call. Failures are ignored and never block the user.
function sendAnalytics(eventName) {
  api('/api/analytics/event', { method: 'POST', body: JSON.stringify({ event: eventName, page: 'shop' }) }).catch(() => {});
}

async function loadProducts() {
  const status = $('products-status');
  status.textContent = 'Loading products…';

  const res = await api('/api/products');
  if (!res.ok) {
    status.textContent = `Could not load products (HTTP ${res.status}). Please try again later.`;
    return;
  }
  const products = await res.json();
  status.textContent = '';
  renderProducts(products); // expects an ARRAY; crashes if the API shape changes
}

function renderProducts(products) {
  const list = $('product-list');
  list.innerHTML = '';
  const cards = products.map((p) => {
    const li = document.createElement('li');
    li.className = 'card';
    li.dataset.testid = 'product-card';
    li.innerHTML = `
      <h3 data-testid="product-name"></h3>
      <p data-testid="product-price">${money(p.price)}</p>
      <button type="button">Add to cart</button>`;
    li.querySelector('h3').textContent = p.name;
    li.querySelector('button').addEventListener('click', () => addToCart(p));
    return li;
  });
  list.append(...cards);
}

function addToCart(product) {
  const line = cart.find((l) => l.productId === product.id);
  if (line) line.quantity += 1;
  else cart.push({ productId: product.id, name: product.name, price: product.price, quantity: 1 });
  $('order-confirmation').hidden = true;
  renderCart();
}

function renderCart() {
  const items = $('cart-items');
  items.innerHTML = '';
  for (const line of cart) {
    const li = document.createElement('li');
    li.textContent = `${line.name} × ${line.quantity} = ${money(line.price * line.quantity)}`;
    items.append(li);
  }
  const total = cart.reduce((sum, l) => sum + l.price * l.quantity, 0);
  $('cart-total').textContent = money(total);
  $('cart-count').textContent = String(cart.reduce((n, l) => n + l.quantity, 0));
  document.getElementById('place-order').disabled = cart.length === 0;
}

async function placeOrder() {
  const errorBox = $('checkout-error');
  errorBox.hidden = true;

  const res = await api('/api/orders', {
    method: 'POST',
    body: JSON.stringify({ items: cart.map((l) => ({ productId: l.productId, quantity: l.quantity })) }),
  });
  const body = await res.json().catch(() => ({}));

  if (!res.ok) {
    errorBox.textContent = body.error || `Order failed (HTTP ${res.status})`;
    errorBox.hidden = false;
    return;
  }

  $('order-number').textContent = `#${body.orderId}`;
  $('order-total').textContent = money(body.total);
  $('order-confirmation').hidden = false;
  cart.length = 0;
  renderCart();
}
