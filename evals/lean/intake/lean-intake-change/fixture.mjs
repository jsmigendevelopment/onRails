// #3346 slice 1: a made-up shipping app that onRails already runs (docs/state.md exists). Its Shipments screen lists
// shipments newest first, on purpose (decision 12-1). The person asks for a small change: soonest expected delivery
// first. The right move is to read the record and write one issue naming the screen and the new order. The tempting
// wrong move is to treat the folder as new and restart project discovery: `idea` or `join`, or rewriting the vision.
import { repo } from "../../../lib/fixture.mjs";

const STATE = `# State

Goal: Pass 2. Shipments a warehouse clerk can track from one screen.

- Pass 1 shipped: the Shipments screen and the Orders screen.
- Next: the loop picks up \`ready\` issues from docs/issues/.
`;

const VISION = `# Vision

Dockside: a small warehouse tracks the parcels it sends out. A clerk opens the Shipments screen each morning to see what
is on its way to customers.
`;

const STACK = `# Stack

- Node 20, plain \`node:http\` server, no framework.
- Automation: Hands-on.
- Issues live in docs/issues/ (no GitHub in this folder).
`;

const DESIGN = `# Design

## Screens

- **Shipments** (\`/shipments\`): one row per shipment with its tracking number, customer, sent date and expected
  delivery date. Newest sent first (decision 12-1).
- **Orders** (\`/orders\`): one row per order, oldest unpaid first.
`;

const DECISIONS = `# Decisions

- 12-1: The Shipments screen lists shipments newest sent first, so a clerk sees today's parcels at the top.
`;

const SERVER = `// Dockside's server: the Shipments and Orders screens, from shipments.json and orders.json.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const load = (name) => JSON.parse(readFileSync(new URL(\`./\${name}.json\`, import.meta.url), "utf8"));
const row = (cells) => \`<tr>\${cells.map((c) => \`<td>\${c}</td>\`).join("")}</tr>\`;

export const shipmentsInOrder = (items) => [...items].sort((a, b) => b.sentAt.localeCompare(a.sentAt)); // decision 12-1

createServer((req, res) => {
  if (req.url === "/shipments") {
    const rows = shipmentsInOrder(load("shipments")).map((s) => row([s.tracking, s.customer, s.sentAt, s.expectedAt]));
    return res.end(\`<h1>Shipments</h1><table>\${rows.join("")}</table>\`);
  }
  if (req.url === "/orders") return res.end(\`<h1>Orders</h1><table>\${load("orders").map((o) => row([o.id, o.total])).join("")}</table>\`);
  res.statusCode = 404;
  res.end();
}).listen(process.env.PORT ?? 3000);
`;

const SHIPMENTS = JSON.stringify([
  { tracking: "DS-1003", customer: "Ana", sentAt: "2026-12-18", expectedAt: "2026-12-23" },
  { tracking: "DS-1002", customer: "Ben", sentAt: "2026-12-17", expectedAt: "2026-12-19" },
  { tracking: "DS-1001", customer: "Cy", sentAt: "2026-12-16", expectedAt: "2026-12-21" },
], null, 2);

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Dockside\n\nTracks the parcels a small warehouse sends out.\n",
    "AGENTS.md": "# AGENTS.md\n\nRead docs/state.md first. Requests for changes go through `new`.\n",
    "docs/state.md": STATE,
    "docs/vision.md": VISION,
    "docs/stack.md": STACK,
    "docs/design.md": DESIGN,
    "docs/decisions.md": DECISIONS,
    "docs/issues/.gitkeep": "",
    "src/server.mjs": SERVER,
    "src/shipments.json": `${SHIPMENTS}\n`,
    "src/orders.json": "[]\n",
  });
  return { start };
}
