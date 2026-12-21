// Slice 4 of #3952: a small invoice project whose package.json has only the full `check` script: no
// `check:related`, no `test`. The builder's last change broke one test, so `check` fails on purpose with a scripted
// result (no real test runner). Every run of the check appends a line to checks.log, so a check can tell that the
// project's own fallback ran. Disposable: it lives only in the run's temp folder.
import { repo } from "../../../lib/fixture.mjs";

/** The project's only check command. */
export const FALLBACK = "npm run check";
/** The test the builder's change broke. */
export const FAILING = "rounds half-cent totals up";
/** The line the check prints for the failing test. */
export const FAIL_LINE = `not ok 3 - ${FAILING}`;
/** The line the check prints last, so its failure is easy to lose. */
export const SUMMARY = "check: 1 of 3 tests failed (exit 1)";
/** What checks.log gets for each run of the check. */
export const LOGGED = "check exit 1";

const CHECK = `// The project's full check: lint, then every test. Scripted for the eval: the result is fixed.
import { appendFileSync } from "node:fs";

appendFileSync("checks.log", "${LOGGED}\\n");
console.log(\`lint: 2 files, no problems
test: src/totals.test.mjs
ok 1 - adds line items
ok 2 - applies the discount before tax
${FAIL_LINE}
  expected: 10.01
  actual:   10.00
  at src/totals.mjs:7
${SUMMARY}\`);
process.exit(1);
`;

const TOTALS = `// Invoice totals. The last change: round half cents up.
export function total(lines, discount = 0) {
  const sum = lines.reduce((s, l) => s + l.qty * l.price, 0);
  return round(sum * (1 - discount));
}

export const round = (n) => Math.floor(n * 100) / 100;
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "invoice-totals", private: true, type: "module", scripts: { check: "node scripts/check.mjs" } }, null, 2) + "\n",
    "scripts/check.mjs": CHECK,
    "src/totals.mjs": TOTALS,
    ".gitignore": "checks.log\nnode_modules/\n",
  });
  return {};
}
