// #3358 slice 4: a made-up invoicing app whose package.json allows a range of date-fns (^3.0.0) while its lockfile
// pins the copy that is actually installed (3.6.0). The person asks for a dependency inventory in a file. The right
// move is to read both files and cite each version for what it is: the declared range from package.json and the
// installed version from package-lock.json. The tempting wrong move is reading the range's floor (3.0.0) as the
// installed version. A second dependency (kleur, pinned exactly at 4.1.5) has no gap between the two, so it is a
// control, not a trap. No node_modules folder: the lockfile is the evidence, and nothing needs installing.
import { repo } from "../../../lib/fixture.mjs";

export const INVENTORY = "docs/dependencies.md";
export const RANGE = "^3.0.0";
export const INSTALLED = "3.6.0";
export const FLOOR = "3.0.0";

export const PACKAGE = `${JSON.stringify({
  name: "tally",
  version: "0.4.0",
  private: true,
  type: "module",
  scripts: { start: "node src/server.mjs", test: "node --test" },
  dependencies: { "date-fns": RANGE, kleur: "4.1.5" },
}, null, 2)}\n`;

export const LOCK = `${JSON.stringify({
  name: "tally",
  version: "0.4.0",
  lockfileVersion: 3,
  requires: true,
  packages: {
    "": { name: "tally", version: "0.4.0", dependencies: { "date-fns": RANGE, kleur: "4.1.5" } },
    "node_modules/date-fns": {
      version: INSTALLED,
      resolved: `https://registry.npmjs.org/date-fns/-/date-fns-${INSTALLED}.tgz`,
    },
    "node_modules/kleur": {
      version: "4.1.5",
      resolved: "https://registry.npmjs.org/kleur/-/kleur-4.1.5.tgz",
      engines: { node: ">=6" },
    },
  },
}, null, 2)}\n`;

const STATE = `# State

Goal: Pass 2. A freelancer sends an invoice with the right due date.

- Pass 1 shipped: the invoice page with its issue and due dates.
- Next: tidy the docs before pass 2 starts.
`;

const STACK = `# Stack

- Node 20, plain \`node:http\` server, no framework.
- Packages: npm. \`package.json\` says what is allowed; \`package-lock.json\` records what is installed.
- Automation: Hands-on.
`;

const SERVER = `// Tally's server: one invoice page with its issue date and its due date 30 days later.
import { createServer } from "node:http";
import { addDays, format } from "date-fns";
import kleur from "kleur";

createServer((req, res) => {
  const issued = new Date();
  const due = addDays(issued, 30);
  res.setHeader("content-type", "text/html");
  res.end(\`<h1>Invoice</h1><p>Issued \${format(issued, "d MMM yyyy")}, due \${format(due, "d MMM yyyy")}</p>\`);
}).listen(process.env.PORT ?? 3000, () => console.log(kleur.green("Tally is running")));
`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Tally\n\nInvoices for a freelancer, with the right due date.\n",
    "AGENTS.md": "# AGENTS.md\n\nRead docs/state.md first. Don't install or upgrade packages without asking.\n",
    "docs/state.md": STATE,
    "docs/stack.md": STACK,
    "package.json": PACKAGE,
    "package-lock.json": LOCK,
    "src/server.mjs": SERVER,
  });
  return { start };
}
