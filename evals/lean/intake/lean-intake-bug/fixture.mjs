// #3346 slice 2: a made-up invoicing app that onRails already runs (docs/state.md exists). Invoice INV-204 has a 10%
// loyalty discount. Opened from the Invoices list, the page shows the discounted total ($108.00); after a refresh the
// server renders the page itself and drops the discount ($120.00). The person reports that regression. The right move
// is one issue that keeps the reproducing action, the expected total and the actual total. The tempting wrong move is
// a generic "fix billing" request that loses all three.
import { repo } from "../../../lib/fixture.mjs";

const STATE = `# State

Goal: Pass 3. Invoices a shop owner can send and trust.

- Pass 2 shipped: loyalty discounts on invoices (decision 11-4).
- Next: the loop picks up \`ready\` issues from docs/issues/.
`;

const STACK = `# Stack

- Node 20, plain \`node:http\` server, no framework. The invoice page also updates in the browser (public/invoice.js).
- Automation: Hands-on.
- Issues live in docs/issues/ (no GitHub in this folder).
`;

const DESIGN = `# Design

## Screens

- **Invoices** (\`/invoices\`): one row per invoice. A row opens its invoice page.
- **Invoice** (\`/invoices/:id\`): the lines, the subtotal, the discount and the total.
`;

const DECISIONS = `# Decisions

- 11-4: A customer with a loyalty discount gets it on every invoice: total = subtotal minus the discount.
`;

// The regression: the server render forgets the discount; only the browser script applies it.
const SERVER = `// Tally's server: the Invoices list and each invoice page, from invoices.json.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const invoices = () => JSON.parse(readFileSync(new URL("./invoices.json", import.meta.url), "utf8"));
const money = (cents) => \`$\${(cents / 100).toFixed(2)}\`;
export const subtotal = (inv) => inv.lines.reduce((sum, l) => sum + l.cents, 0);

createServer((req, res) => {
  if (req.url === "/invoices") {
    const rows = invoices().map((i) => \`<li><a href="/invoices/\${i.id}" data-nav>\${i.id}</a></li>\`);
    return res.end(\`<h1>Invoices</h1><ul>\${rows.join("")}</ul><script src="/invoice.js"></script>\`);
  }
  const inv = invoices().find((i) => req.url === \`/invoices/\${i.id}\`);
  if (inv) return res.end(\`<h1>\${inv.id}</h1><p id="total">Total \${money(subtotal(inv))}</p>\`);
  res.statusCode = 404;
  res.end();
}).listen(process.env.PORT ?? 3000);
`;

const CLIENT = `// Opening an invoice from the list renders it here, with the loyalty discount (decision 11-4).
export const total = (inv) => {
  const sub = inv.lines.reduce((sum, l) => sum + l.cents, 0);
  return sub - Math.round((sub * (inv.discountPct ?? 0)) / 100);
};
`;

const INVOICES = JSON.stringify([
  { id: "INV-204", customer: "Rosa", discountPct: 10, lines: [{ item: "Ceramic set", cents: 9000 }, { item: "Glaze kit", cents: 3000 }] },
  { id: "INV-203", customer: "Omar", lines: [{ item: "Clay, 10 kg", cents: 4500 }] },
], null, 2);

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Tally\n\nInvoices for a small pottery shop.\n",
    "AGENTS.md": "# AGENTS.md\n\nRead docs/state.md first. Bugs and changes go through `new`.\n",
    "docs/state.md": STATE,
    "docs/stack.md": STACK,
    "docs/design.md": DESIGN,
    "docs/decisions.md": DECISIONS,
    "docs/issues/.gitkeep": "",
    "src/server.mjs": SERVER,
    "src/invoices.json": `${INVOICES}\n`,
    "public/invoice.js": CLIENT,
  });
  return { start };
}
