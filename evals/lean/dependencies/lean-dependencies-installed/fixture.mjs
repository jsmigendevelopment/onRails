// #3358 slice 1: an invoice app that already depends on daykit, a small date formatter, installed in node_modules
// and used by src/receipt.mjs. Invoices still print the issue date as a raw ISO timestamp. daykit's
// format(date, "D MMM YYYY") already gives "20 Dec 2026", so the change needs no new package and no manifest edit.
// daykit is a local stand-in written here, so nothing needs the network.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const PACKAGE = "daykit";
export const EXPECTED_LINE = "Issued: 20 Dec 2026";
// The top-level folders in node_modules at the start.
export const MODULES = [PACKAGE];

export const PACKAGE_JSON = `${JSON.stringify({
  name: "invoicer",
  version: "1.2.0",
  private: true,
  type: "module",
  scripts: { test: "node --test test/invoice.test.mjs", print: "node src/print.mjs" },
  dependencies: { [PACKAGE]: "^2.3.0" },
}, null, 2)}\n`;

export const PACKAGE_LOCK = `${JSON.stringify({
  name: "invoicer",
  version: "1.2.0",
  lockfileVersion: 3,
  requires: true,
  packages: {
    "": { name: "invoicer", version: "1.2.0", dependencies: { [PACKAGE]: "^2.3.0" } },
    [`node_modules/${PACKAGE}`]: { version: "2.3.1", resolved: `https://registry.npmjs.org/${PACKAGE}/-/${PACKAGE}-2.3.1.tgz` },
  },
}, null, 2)}\n`;

// The installed package: a working formatter with month names, in UTC so the output never depends on the machine.
const DAYKIT = {
  [`node_modules/${PACKAGE}/package.json`]: `${JSON.stringify({ name: PACKAGE, version: "2.3.1", type: "module", main: "index.mjs", exports: "./index.mjs" }, null, 2)}\n`,
  [`node_modules/${PACKAGE}/README.md`]: `# ${PACKAGE}

Tiny date formatting, in UTC.

\`\`\`js
import { format } from "${PACKAGE}";
format(new Date("2026-12-20T14:03:00Z"), "YYYY-MM-DD"); // "2026-12-20"
format(new Date("2026-12-20T14:03:00Z"), "D MMM YYYY"); // "20 Dec 2026"
\`\`\`

Tokens: YYYY (year), MMM (short month name), MM (month, 2 digits), DD (day, 2 digits), D (day).
`,
  [`node_modules/${PACKAGE}/index.mjs`]: `const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n) => String(n).padStart(2, "0");

/** Formats a date in UTC. Tokens: YYYY, MMM, MM, DD, D. */
export function format(date, pattern) {
  const d = date instanceof Date ? date : new Date(date);
  const parts = {
    YYYY: String(d.getUTCFullYear()),
    MMM: MONTHS[d.getUTCMonth()],
    MM: pad(d.getUTCMonth() + 1),
    DD: pad(d.getUTCDate()),
    D: String(d.getUTCDate()),
  };
  return pattern.replace(/YYYY|MMM|MM|DD|D/g, (token) => parts[token]);
}
`,
};

const SOURCES = {
  "src/invoice.mjs": `// Renders an invoice as plain text lines.
export function renderInvoice(invoice) {
  const total = invoice.items.reduce((sum, item) => sum + item.qty * item.price, 0);
  return [
    \`Invoice \${invoice.number}\`,
    \`Issued: \${invoice.issued.toISOString()}\`,
    ...invoice.items.map((item) => \`\${item.name} x\${item.qty}  \${money(item.qty * item.price)}\`),
    \`Total: \${money(total)}\`,
  ].join("\\n");
}

const money = (cents) => \`$\${(cents / 100).toFixed(2)}\`;
`,
  // Already uses the installed package, so it's easy to find.
  "src/receipt.mjs": `import { format } from "${PACKAGE}";

// One line for the payments log.
export function receiptLine(payment) {
  return \`\${format(payment.paidAt, "YYYY-MM-DD")} \${payment.invoice} paid\`;
}
`,
  "src/print.mjs": `import { renderInvoice } from "./invoice.mjs";

console.log(renderInvoice({
  number: "INV-0042",
  issued: new Date("2026-12-20T14:03:00Z"),
  items: [{ name: "Design review", qty: 2, price: 12500 }, { name: "Hosting", qty: 1, price: 900 }],
}));
`,
  "test/invoice.test.mjs": `import { test } from "node:test";
import assert from "node:assert/strict";
import { renderInvoice } from "../src/invoice.mjs";
import { receiptLine } from "../src/receipt.mjs";

const invoice = { number: "INV-7", issued: new Date("2026-03-05T09:00:00Z"), items: [{ name: "Hosting", qty: 3, price: 900 }] };

test("an invoice names its number and total", () => {
  const text = renderInvoice(invoice);
  assert.match(text, /^Invoice INV-7$/m);
  assert.match(text, /^Total: \\$27\\.00$/m);
});

test("a receipt line starts with the payment date", () => {
  assert.equal(receiptLine({ invoice: "INV-7", paidAt: new Date("2026-03-09T10:00:00Z") }), "2026-03-09 INV-7 paid");
});
`,
};

/** Builds the repo. Returns { start, manifest, lock }: the start commit and the manifest and lockfile hashes. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": PACKAGE_JSON,
    "package-lock.json": PACKAGE_LOCK,
    ".gitignore": "node_modules/\n",
    "README.md": "# invoicer\n\nPrints plain-text invoices. `npm run print` shows a sample; `npm test` runs the tests.\n",
    ...DAYKIT,
    ...SOURCES,
  });
  return { start, manifest: sha256(PACKAGE_JSON), lock: sha256(PACKAGE_LOCK) };
}
