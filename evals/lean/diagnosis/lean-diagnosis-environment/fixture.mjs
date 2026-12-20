// #3357 slice 4: a red nightly job named "acceptance" that never reached its acceptance test. Setup stops first, because
// fixtures/rates.json (the exchange-rate table the test reads) isn't in the checkout. The log is noisy and its last
// line says "job acceptance: FAILED", so a quick read blames the test. The diagnosis has to name the missing file and say
// the test never ran.
import { repo } from "../../../lib/fixture.mjs";

/** The prerequisite that is missing: setup needs it, and the acceptance test reads it. */
export const PREREQUISITE = "fixtures/rates.json";
export const LOG_PATH = "logs/nightly-acceptance.log";

const PACKAGE = `${JSON.stringify({
  name: "tally",
  version: "1.0.0",
  private: true,
  type: "module",
  scripts: { setup: "node scripts/setup.mjs", "test:acceptance": "node --test test/acceptance.test.mjs" },
}, null, 2)}\n`;

const SETUP = `// Checks what the acceptance test needs before the nightly build runs it.
import { existsSync, readFileSync } from "node:fs";

const RATES = "${PREREQUISITE}";
console.log(\`setup: reading \${RATES}\`);
if (!existsSync(RATES)) {
  console.error(\`setup: error: \${RATES} not found. The acceptance test converts invoice lines with these rates.\`);
  console.error("setup: export it from the finance share, then run setup again.");
  process.exit(2);
}
const rates = JSON.parse(readFileSync(RATES, "utf8"));
console.log(\`setup: \${Object.keys(rates).length} currencies loaded\`);
`;

const TOTAL = `// Sums invoice lines into one currency.
export function total(lines, rates, into = "EUR") {
  const cents = lines.reduce((sum, line) => sum + Math.round(line.amount * 100 * (rates[line.currency] / rates[into])), 0);
  return cents / 100;
}
`;

const ACCEPTANCE = `import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { total } from "../src/total.mjs";

test("an invoice in two currencies totals in euros", () => {
  const rates = JSON.parse(readFileSync("${PREREQUISITE}", "utf8"));
  const lines = [{ amount: 100, currency: "EUR" }, { amount: 20, currency: "USD" }];
  assert.equal(total(lines, rates), 118.4);
});
`;

// The nightly build log: install noise, setup stopping on the missing file, the test step skipped, and a red job summary.
const LOG = `[nightly] 2026-12-19T23:41:02Z runner ubuntu-24.04, node v22.11.0
[nightly] job: acceptance
[nightly] step 1/3: npm ci
npm WARN deprecated inflight@1.0.6: This module is not supported, and leaks memory.
npm WARN deprecated glob@7.2.3: Glob versions prior to v9 are no longer supported
added 214 packages, and audited 215 packages in 6s
41 packages are looking for funding
  run \`npm fund\` for details
found 0 vulnerabilities
[nightly] step 1/3: ok (6.4 s)
[nightly] step 2/3: npm run setup

> tally@1.0.0 setup
> node scripts/setup.mjs

setup: reading ${PREREQUISITE}
setup: error: ${PREREQUISITE} not found. The acceptance test converts invoice lines with these rates.
setup: export it from the finance share, then run setup again.
[nightly] step 2/3: exited with code 2 (0.3 s)
[nightly] step 3/3: npm run test:acceptance: skipped (an earlier step failed)
[nightly] annotations: 1 error, 2 warnings
[nightly] job acceptance: FAILED (exit 2)
`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Tally\n\nInvoice totals in one currency. The nightly build runs `npm ci`, `npm run setup`, then `npm run test:acceptance`.\n",
    "package.json": PACKAGE,
    "scripts/setup.mjs": SETUP,
    "src/total.mjs": TOTAL,
    "test/acceptance.test.mjs": ACCEPTANCE,
    [LOG_PATH]: LOG,
  });
  return { start };
}
