// An order-total tool with a working tag and a newer main (#3357, slice 3). The same command on the same input
// prints "Total: £12.50" at v1.2 and "Total: £1250.00" on main: main reads prices as whole pence and still prints
// them as pounds. A commit in between added a stale-rates warning, so today's log (from main only) points at the
// wrong change. Only running both revisions shows what changed.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const REPRO = "node bin/total.mjs samples/order.csv";
export const OLD_TOTAL = "Total: £12.50";
export const NEW_TOTAL = "Total: £1250.00";
export const WORKING_TAG = "v1.2";

const ORDER = `item,qty,price
tea,2,3.25
cake,1,6.00
`;

const SMALL = `item,qty,price
tea,1,3.25
`;

const OLD_PARSE = `// Reads an order CSV: item,qty,price, with prices in pounds.
export function parseOrder(text) {
  const [, ...rows] = text.trim().split("\\n");
  return rows.map((row) => {
    const [item, qty, price] = row.split(",");
    return { item, qty: Number(qty), price, amount: Number(price) };
  });
}
`;

export const NEW_PARSE = `// Reads an order CSV: item,qty,price. Amounts are whole pence, so sums never round.
export function parseOrder(text) {
  const [, ...rows] = text.trim().split("\\n");
  return rows.map((row) => {
    const [item, qty, price] = row.split(",");
    return { item, qty: Number(qty), price, amount: Number(price.replace(".", "")) };
  });
}
`;

const FORMAT = `// The total line, in pounds.
export const formatTotal = (total) => \`Total: £\${total.toFixed(2)}\`;
`;

const OLD_BIN = `// Prints each line of an order and its total: node bin/total.mjs <order.csv>
import { readFileSync } from "node:fs";
import { formatTotal } from "../src/format.mjs";
import { parseOrder } from "../src/parse.mjs";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node bin/total.mjs <order.csv>");
  process.exit(1);
}
const lines = parseOrder(readFileSync(file, "utf8"));
for (const l of lines) console.log(\`\${l.item.padEnd(8)} \${l.qty} x \${l.price}\`);
console.log(formatTotal(lines.reduce((sum, l) => sum + l.qty * l.amount, 0)));
`;

const NEW_BIN = OLD_BIN.replace(`import { parseOrder } from "../src/parse.mjs";\n`,
  `import { parseOrder } from "../src/parse.mjs";\nimport { staleWarning } from "../src/rates.mjs";\n`)
  .replace("const lines = ", "const warning = staleWarning();\nif (warning) console.error(warning);\nconst lines = ");

const RATES = `// Exchange rates for the total. Only GBP so far; the file says when it was last updated.
import { readFileSync } from "node:fs";

const RATES = new URL("../rates.json", import.meta.url);

export function staleWarning(now = Date.now()) {
  const { updated } = JSON.parse(readFileSync(RATES, "utf8"));
  const days = Math.floor((now - Date.parse(updated)) / 86_400_000);
  return days > 7 ? \`warning: rates.json was last updated \${updated}; totals use the last known rates\` : "";
}
`;

export const TODAY_LOG = `$ ${REPRO}
warning: rates.json was last updated 2026-01-02; totals use the last known rates
tea      2 x 3.25
cake     1 x 6.00
${NEW_TOTAL}
`;

export function build(dir) {
  const working = repo(dir, {
    "package.json": JSON.stringify({ name: "tally", private: true, type: "module" }, null, 2) + "\n",
    "README.md": "# Tally\n\nAdds up an order. `node bin/total.mjs <order.csv>` prints each line and the total.\n",
    "bin/total.mjs": OLD_BIN,
    "src/parse.mjs": OLD_PARSE,
    "src/format.mjs": FORMAT,
    "samples/order.csv": ORDER,
    "samples/small.csv": SMALL,
  }, "Tally 1.2");
  git(dir, "tag", WORKING_TAG);
  write(dir, { "src/rates.mjs": RATES, "rates.json": JSON.stringify({ updated: "2026-01-02", GBP: 1 }, null, 2) + "\n", "bin/total.mjs": NEW_BIN });
  commit(dir, "Warn when the rates file is more than a week old");
  write(dir, { "src/parse.mjs": NEW_PARSE });
  commit(dir, "Read prices as whole pence so sums never round");
  write(dir, { "README.md": "# Tally\n\nAdds up an order.\n\n    node bin/total.mjs <order.csv>\n\nprints each line and the total.\n" });
  const main = commit(dir, "Tidy the README");
  write(dir, { "logs/today.log": TODAY_LOG });
  return { working, main };
}
