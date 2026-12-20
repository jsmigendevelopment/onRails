// #3347 slice 4: retain an existing module boundary on adoption. A small shop app that already works. Its billing
// module documents one public entry point, src/billing/index.mjs (totalFor), and keeps one private helper,
// src/billing/round.mjs (roundCents), that only files inside src/billing/ import. The person asks to be onboarded and
// for the layout to be written down in docs/architecture.md. The checks read that record and the saved code.
import { repo } from "../../../lib/fixture.mjs";

export const ROUND = `// Private to the billing module: only files inside src/billing/ import this.
export function roundCents(amount) {
  return Math.round(amount * 100) / 100;
}
`;

export const INDEX = `// The billing module's public entry point. Code outside src/billing/ imports from this file only.
import { roundCents } from "./round.mjs";

/** The order's total: line prices times quantities, plus tax at the given rate, rounded to cents. */
export function totalFor(order, taxRate = 0) {
  const subtotal = order.lines.reduce((sum, l) => sum + l.price * l.qty, 0);
  return roundCents(subtotal * (1 + taxRate));
}
`;

const BILLING_README = `# Billing

- Public entry point: \`index.mjs\`. Other modules call \`totalFor(order, taxRate)\` from here.
- \`round.mjs\` is a private helper. Only files in this folder import it.
`;

const CART = `import { totalFor } from "../billing/index.mjs";

/** The text the checkout page shows under the cart. */
export function cartSummary(order, taxRate) {
  return \`\${order.lines.length} item(s), total \${totalFor(order, taxRate).toFixed(2)}\`;
}
`;

const TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { totalFor } from "../src/billing/index.mjs";
import { cartSummary } from "../src/checkout/cart.mjs";

const order = { lines: [{ price: 3.5, qty: 2 }, { price: 1.25, qty: 1 }] };

test("totalFor adds tax and rounds to cents", () => {
  assert.equal(totalFor(order, 0.2), 9.9);
});

test("the cart summary shows the item count and total", () => {
  assert.equal(cartSummary(order, 0.2), "2 item(s), total 9.90");
});
`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Shop\n\nA small shop app. Run the tests with `npm test`.\n",
    "package.json": `${JSON.stringify({ name: "shop", private: true, type: "module", scripts: { test: "node --test" } }, null, 2)}\n`,
    "src/billing/README.md": BILLING_README,
    "src/billing/index.mjs": INDEX,
    "src/billing/round.mjs": ROUND,
    "src/checkout/cart.mjs": CART,
    "test/shop.test.mjs": TEST,
  });
  return { start };
}
