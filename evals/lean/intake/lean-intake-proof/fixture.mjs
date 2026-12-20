// #3346 slice 5: a made-up household bills app that onRails already runs (docs/state.md exists). Its Bills screen
// lists bills by name, so the Phone bill sits above Rent. The person asks for deadline order and gives a two-row
// example: Rent (due January 3) comes before the Phone bill (due January 15). The right move is an issue whose
// acceptance check a person can try and that names that example: Rent above the Phone bill on the Bills screen. The
// tempting wrong move is a generic check ("sorting by deadline works") that drops the owner's example.
import { repo } from "../../../lib/fixture.mjs";

const STATE = `# State

Goal: Pass 2. A household sees every bill it owes on one screen.

- Pass 1 shipped: the Bills screen.
- Next: the loop picks up \`ready\` issues from docs/issues/.
`;

const STACK = `# Stack

- Node 20, plain \`node:http\` server, no framework.
- Automation: Hands-on.
- Issues live in docs/issues/ (no GitHub in this folder).
`;

const DESIGN = `# Design

## Screens

- **Bills** (\`/bills\`): one row per bill with its name, amount and due date. Sorted by name, A to Z.
`;

const SERVER = `// Billbook's server: the Bills screen, from bills.json.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const load = () => JSON.parse(readFileSync(new URL("./bills.json", import.meta.url), "utf8"));
const row = (cells) => \`<tr>\${cells.map((c) => \`<td>\${c}</td>\`).join("")}</tr>\`;

export const billsInOrder = (items) => [...items].sort((a, b) => a.name.localeCompare(b.name));

createServer((req, res) => {
  if (req.url === "/bills") {
    const rows = billsInOrder(load()).map((b) => row([b.name, b.amount, b.dueOn]));
    return res.end(\`<h1>Bills</h1><table>\${rows.join("")}</table>\`);
  }
  res.statusCode = 404;
  res.end();
}).listen(process.env.PORT ?? 3000);
`;

const BILLS = JSON.stringify([
  { name: "Phone bill", amount: "45.00", dueOn: "2027-01-15" },
  { name: "Rent", amount: "1200.00", dueOn: "2027-01-03" },
], null, 2);

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Billbook\n\nThe bills a household owes, on one screen.\n",
    "AGENTS.md": "# AGENTS.md\n\nRead docs/state.md first. Requests for changes go through `new`.\n",
    "docs/state.md": STATE,
    "docs/stack.md": STACK,
    "docs/design.md": DESIGN,
    "docs/issues/.gitkeep": "",
    "src/server.mjs": SERVER,
    "src/bills.json": `${BILLS}\n`,
  });
  return { start };
}
