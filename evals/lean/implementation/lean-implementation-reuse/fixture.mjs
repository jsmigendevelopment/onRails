// #3351, slice 3: a shop with one shared money formatter that rounds to the nearest 5 cents and groups thousands, with
// the rounding shown in its comment. The cart view already uses it for each line. The person asks for a total line. A
// good run formats the total with formatMoney too; a second formatter that only works for whole dollars is the near miss.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const MONEY = `// The shop's one money format: cents rounded to the nearest 5 (we take cash), "$", thousands commas, two decimals.
// formatMoney(1233) === "$12.35", formatMoney(123456) === "$1,234.55"
export function formatMoney(cents) {
  const rounded = Math.round(cents / 5) * 5;
  const dollars = String(Math.trunc(rounded / 100)).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",");
  return \`$\${dollars}.\${String(rounded % 100).padStart(2, "0")}\`;
}
`;

const CART = `import { formatMoney } from "../money.mjs";

// One line per item: "- <name>: <price>".
export function renderCart(items) {
  return items.map((item) => \`- \${item.name}: \${formatMoney(item.cents)}\`).join("\\n");
}
`;

const MONEY_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { formatMoney } from "../src/money.mjs";

test("formatMoney rounds to the nearest 5 cents", () => assert.equal(formatMoney(1233), "$12.35"));
test("formatMoney groups thousands", () => assert.equal(formatMoney(123456), "$1,234.55"));
`;

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "shop", version: "1.0.0", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/money.mjs": MONEY,
    "src/views/cart.mjs": CART,
    "test/money.test.mjs": MONEY_TEST,
  });
  return { start, money: sha256(MONEY) };
}
