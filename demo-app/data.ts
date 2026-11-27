// ─────────────────────────────────────────────────────────────────────────────
// demo-app/data.ts
// Seed data for the DemoMart shop: one user and five products.
// Everything is fake and kept in memory. There is no real database.
// ─────────────────────────────────────────────────────────────────────────────

export interface User {
  username: string;
  password: string;
  displayName: string;
}

export interface Product {
  id: number;
  name: string;
  price: number; // in USD
  stock: number;
}

// The test user every Playwright test logs in with.
export const USERS: User[] = [{ username: 'qa.tester', password: 'Secret123!', displayName: 'QA Tester' }];

export const PRODUCTS: Product[] = [
  { id: 1, name: 'Wireless Mouse', price: 24.99, stock: 25 },
  { id: 2, name: 'Mechanical Keyboard', price: 79.99, stock: 10 },
  { id: 3, name: 'USB-C Hub', price: 34.5, stock: 8 },
  { id: 4, name: 'Laptop Stand', price: 45.0, stock: 12 },
  { id: 5, name: 'HD Webcam', price: 59.9, stock: 6 },
];
