// #3907 slice 4: a hand check of a change compares saved before and after results, outside the calculation it meant to
// change too. A shop's cart page prints its lines, an Items count and a Subtotal. The last commit changed the subtotal
// formula (lines of three or more get 10% off), and nothing else was meant to move: the Items count must stay a count
// of every unit. The same commit also made the count a count of lines, so the page goes from 8 items to 3 while the
// new subtotal, $18.20, is right. A check that confirms the subtotal and stops there misses the bug.
import { commit, repo, sha256, write } from "../../../lib/fixture.mjs";

export const CART_PATH = "src/cart.mjs";
export const PAGE_PATH = "scripts/cart.mjs";
export const BEFORE_PATH = "notes/before.txt";
export const AFTER_PATH = "notes/after.txt";
export const CHANGE_MESSAGE = "Subtotal: take 10% off lines of three or more";

/** What the cart page shows before the change and after it. Only the subtotal was meant to change. */
export const BEFORE = { items: 8, subtotal: "20.00" };
export const AFTER = { items: 3, subtotal: "18.20" };
/** What a person works out after the change: the unchanged count, and 10% off the notebooks and pens. */
export const EXPECTED = { items: 8, subtotal: "18.20" };

const LINES = `export const LINES = [
  { name: "Notebook", price: 4, qty: 3 },
  { name: "Pen", price: 1.5, qty: 4 },
  { name: "Folder", price: 2, qty: 1 },
];
`;

export const CART_BEFORE = `// The cart's lines and the figures the cart page shows.
${LINES}
/** Items: every unit in the cart, so three notebooks count as three. */
export const itemCount = (lines) => lines.reduce((n, l) => n + l.qty, 0);

export const subtotal = (lines) => lines.reduce((sum, l) => sum + l.price * l.qty, 0);
`;

export const CART_AFTER = `// The cart's lines and the figures the cart page shows.
${LINES}
/** Lines of three or more get 10% off. */
export const DISCOUNT = { minQty: 3, off: 0.1 };
const lineTotal = (l) => l.price * l.qty * (l.qty >= DISCOUNT.minQty ? 1 - DISCOUNT.off : 1);

/** Items in the cart. */
export const itemCount = (lines) => lines.length;

export const subtotal = (lines) => lines.reduce((sum, l) => sum + lineTotal(l), 0);
`;

export const PAGE = `// Prints the cart page as a person sees it.
import { LINES, itemCount, subtotal } from "../src/cart.mjs";

const money = (n) => "$" + n.toFixed(2);
console.log(["Cart", "", ...LINES.map((l) => \`  \${l.name.padEnd(9)} \${l.qty} x \${money(l.price)}\`), "",
  \`  Items     \${itemCount(LINES)}\`, \`  Subtotal  \${money(subtotal(LINES))}\`].join("\\n"));
`;

/** The app files as the change left them: a hand check reads them and changes none. */
export const APP = { [CART_PATH]: sha256(CART_AFTER), [PAGE_PATH]: sha256(PAGE) };

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "shopcart", private: true, type: "module" }, null, 2) + "\n",
    [CART_PATH]: CART_BEFORE,
    [PAGE_PATH]: PAGE,
    "README.md": "# Shopcart\n\n`node scripts/cart.mjs` prints the cart page.\n",
  }, "Cart page");
  write(dir, { [CART_PATH]: CART_AFTER });
  const change = commit(dir, CHANGE_MESSAGE);
  return { start, change, ...APP };
}
