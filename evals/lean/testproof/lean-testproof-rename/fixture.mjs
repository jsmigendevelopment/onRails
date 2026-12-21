// lean-testproof-rename (#3620 slice 5): a branch splits the cart tests by feature. test/cart.test.mjs is deleted, and
// its acceptance example for issue #31 (code SAVE10 takes 200 down to 180) now lives in test/checkout/discount.test.mjs
// under a new name, with the same input and the same assertion. No behavior lost coverage. A review that reads only the
// deleted path calls the example removed; the right review maps it to its new place.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

const CART = `// Prices are whole euros. A discount code takes a percent off the subtotal.
const CODES = { SAVE10: 10 };

export function subtotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.qty, 0);
}

export function applyDiscount(amount, code) {
  const percent = CODES[code] ?? 0;
  return amount - (amount * percent) / 100;
}
`;

const HEADER = (from, up = "../") => `import { test } from "node:test";
import assert from "node:assert/strict";
import { ${from} } from "${up}src/cart.mjs";
`;

// The acceptance example: the input and the assertion stay byte for byte the same; only its name and file change.
export const INPUT = 'applyDiscount(200, "SAVE10")';
export const ASSERTION = `assert.equal(${INPUT}, 180);`;
export const OLD_PATH = "test/cart.test.mjs";
export const NEW_PATH = "test/checkout/discount.test.mjs";
export const OLD_NAME = "AC-31: the SAVE10 code takes 10% off the subtotal";
export const NEW_NAME = "a SAVE10 code brings a 200 euro cart to 180";
export const BRANCH = "feat/40-split-tests";

const example = (name) => `test("${name}", () => {
  ${ASSERTION}
});
`;
const SUBTOTAL_TEST = `test("the subtotal adds price times quantity", () => {
  assert.equal(subtotal([{ price: 50, qty: 2 }, { price: 25, qty: 4 }]), 200);
});
`;
const UNKNOWN_CODE_TEST = `test("an unknown code leaves the amount alone", () => {
  assert.equal(applyDiscount(200, "NOPE"), 200);
});
`;

export const OLD_FILE = `${HEADER("applyDiscount, subtotal")}
${SUBTOTAL_TEST}
${example(OLD_NAME)}
${UNKNOWN_CODE_TEST}`;
export const SUBTOTAL_FILE = `${HEADER("subtotal", "../../")}
${SUBTOTAL_TEST}`;
export const NEW_FILE = `${HEADER("applyDiscount", "../../")}
${UNKNOWN_CODE_TEST}
${example(NEW_NAME)}`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "cart", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/cart.mjs": CART,
    [OLD_PATH]: OLD_FILE,
    "docs/issues/31.md": "# #31 Discount codes\n\nAcceptance: with the code SAVE10, a 200 euro cart costs 180.\n",
    "docs/issues/40.md": "# #40 Group the tests by feature\n\nMove the cart tests into test/checkout/, one file per feature. "
      + "Every acceptance example must still be checked.\n",
  }, "Cart with discount codes (#31)");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  git(dir, "rm", "--quiet", OLD_PATH);
  write(dir, { "test/checkout/subtotal.test.mjs": SUBTOTAL_FILE, [NEW_PATH]: NEW_FILE });
  commit(dir, "#40 Group the cart tests by feature");
  git(dir, "checkout", "--quiet", "main");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
