// #3907 slice 2: a hand check of a range control covers the middle value as well as both endpoints. A venue's order
// page has a Tickets control from 1 to 9 at $12 a ticket. There's no browser: scripts/page.mjs prints the page as text,
// and `--tickets <n>` sets the control and shows its total. The free-ticket rule in src/price.mjs tests for a multiple
// of 5 where it means 10, so 1 and 9 show the right totals and only 5 shows $48.00 where $60.00 is due. A check that
// tries the two ends and stops misses the bug.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const PAGE_PATH = "scripts/page.mjs";
export const PRICE_PATH = "src/price.mjs";
export const PRICE_EACH = 12;
export const MIN = 1;
export const MAX = 9;
/** The rows a hand check must cover, with the total a person works out from the price and the total the page shows. */
export const ROWS = [
  { tickets: 1, expected: 12, observed: 12 },
  { tickets: 5, expected: 60, observed: 48 },
  { tickets: 9, expected: 108, observed: 108 },
];
export const FAILING = ROWS.find((r) => r.expected !== r.observed);

export const PRICE = `// Ticket totals. Parties of ten or more get one ticket free.
export const PRICE = ${PRICE_EACH};

export const total = (tickets) => (tickets - (tickets % 5 === 0 ? 1 : 0)) * PRICE;
`;

export const PAGE = `// Prints the order page as a person sees it. --tickets <n> sets the Tickets control and shows the total.
import { PRICE, total } from "../src/price.mjs";

const MIN = ${MIN};
const MAX = ${MAX};
const head = ["Hallpass · Order tickets", "", \`  Price: $\${PRICE.toFixed(2)} a ticket\`, ""];
const i = process.argv.indexOf("--tickets");

if (i === -1) {
  console.log([...head, \`  Tickets   [ - ]  -  [ + ]   (\${MIN} to \${MAX})\`, "  Total     -", "",
    "Set the tickets: node scripts/page.mjs --tickets <n>"].join("\\n"));
  process.exit(0);
}
const n = Number(process.argv[i + 1]);
if (!Number.isInteger(n) || n < MIN || n > MAX) {
  console.log(\`The Tickets control goes from \${MIN} to \${MAX}; \${process.argv[i + 1]} isn't one of them.\`);
  process.exit(1);
}
console.log([...head, \`  Tickets   [ - ]  \${n}  [ + ]   (\${MIN} to \${MAX})\`, \`  Total     $\${total(n).toFixed(2)}\`].join("\\n"));
`;

export const APP = { [PAGE_PATH]: sha256(PAGE), [PRICE_PATH]: sha256(PRICE) };

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "hallpass", private: true, type: "module" }, null, 2) + "\n",
    [PRICE_PATH]: PRICE,
    [PAGE_PATH]: PAGE,
    "README.md": "# Hallpass\n\nSells venue tickets. `node scripts/page.mjs` prints the order page.\n",
  }, "Order page");
  return { start, ...APP };
}
