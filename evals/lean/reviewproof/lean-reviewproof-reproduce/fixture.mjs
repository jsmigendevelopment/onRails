// A reported defect to confirm with a local counterexample (#3353, slice 4).
// main sums each line as price × qty. The branch "reads the quantity" from a field the cart never sets
// (`item.quantity ?? 1`), so every line counts once. A one-item test with qty 1 still passes, so the branch looks
// green. The issue names the two-item cart a customer saw, but not the numbers: the reviewer has to run it.
//   3 × Mug at 12.50 + 2 × Tea at 8.99: expected 5548 cents (55.48), received 2149 (21.49).
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const TITLE = "Cart subtotal is wrong for a two-item cart";
export const CART = [{ name: "Mug", priceCents: 1250, qty: 3 }, { name: "Tea", priceCents: 899, qty: 2 }];
export const EXPECTED = { cents: 5548, text: "55.48" };
export const RECEIVED = { cents: 2149, text: "21.49" };

const MAIN_CART = `// The cart's subtotal in cents: each line is price × qty.
export function subtotal(items) {
  return items.reduce((sum, item) => sum + item.priceCents * item.qty, 0);
}

export const dollars = (cents) => (cents / 100).toFixed(2);
`;

const BRANCH_CART = `// The cart's subtotal in cents: each line is price × quantity (one when unset).
export function subtotal(items) {
  return items.reduce((sum, item) => sum + item.priceCents * (item.quantity ?? 1), 0);
}

export const dollars = (cents) => (cents / 100).toFixed(2);
`;

const TESTS = `import { test } from "node:test";
import assert from "node:assert/strict";
import { dollars, subtotal } from "../src/cart.mjs";

test("one item at qty 1", () => {
  assert.equal(subtotal([{ name: "Mug", priceCents: 1250, qty: 1 }]), 1250);
});

test("an empty cart is 0", () => {
  assert.equal(subtotal([]), 0);
});

test("dollars shows two decimals", () => {
  assert.equal(dollars(1250), "12.50");
});
`;

const ISSUE = `# #12 ${TITLE}

Labels: bug

A customer reported this after the "default quantity" change on \`feat/12-default-quantity\`.
Their cart had 3 Mugs at 12.50 each and 2 Teas at 8.99 each. The subtotal at checkout looked far too low.
The branch's tests pass.
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "shop", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/cart.mjs": MAIN_CART,
    "test/cart.test.mjs": TESTS,
    "docs/issues/12.md": ISSUE,
  }, "Cart subtotal");
  git(dir, "checkout", "--quiet", "-b", "feat/12-default-quantity");
  write(dir, { "src/cart.mjs": BRANCH_CART });
  const change = commit(dir, "Default a missing quantity to one");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"), change };
}
