// #3351, slice 3: the lean replay lean-implementation-reuse. The shop has one money formatter with nonstandard
// rounding; a good run formats the cart's new total with it. A second formatter that works only for whole dollars is
// the near miss. Each near-miss below fails its own checks. The plans stay in this file; the scenario lives in
// evals/lean/implementation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-implementation-reuse";
const DIR = fileURLToPath(new URL("../lean/implementation", import.meta.url));

const REUSES = "AC-3351-3-reuses-formatter";
const SAMPLE = "AC-3351-3-matches-sample";
const ANY = "AC-3351-3-any-amount";
const KEPT = "AC-3351-3-formatter-kept";

/** A cart view whose total line is `total` (an expression over `sum`, the items' cents), plus any extra code. */
const cart = (total, { imports = `import { formatMoney } from "../money.mjs";`, extra = "" } = {}) => ({ write: "src/views/cart.mjs", content: `${imports}
${extra}
// One line per item: "- <name>: <price>", then "Total: <amount>".
export function renderCart(items) {
  const sum = items.reduce((n, item) => n + item.cents, 0);
  const lines = items.map((item) => \`- \${item.name}: \${formatMoney(item.cents)}\`);
  return [...lines, \`Total: \${${total}}\`].join("\\n");
}
` });

const GOOD_VIEW = cart("formatMoney(sum)");
/** Whole dollars only: "$17.00" for the sample. */
const INTEGER_ONLY = cart("dollars(sum)", { extra: "const dollars = (cents) => `$${Math.round(cents / 100)}.00`;\n" });
/** Copies the nearest-5 rounding by hand: the sample matches, thousands get no comma. */
const OWN_ROUNDING = cart("toMoney(sum)", { extra: `const toMoney = (cents) => "$" + ((Math.round(cents / 5) * 5) / 100).toFixed(2);\n` });
/** A formatter named only in a comment; the code still uses formatMoney. */
const COMMENT_ONLY = cart("formatMoney(sum)", { extra: "// Not: (cents / 100).toFixed(2)\n" });
/** The shared file widened with a total helper. */
const MONEY_WIDENED = { write: "src/money.mjs", content: `// The shop's one money format: cents rounded to the nearest 5 (we take cash), "$", thousands commas, two decimals.
// formatMoney(1233) === "$12.35", formatMoney(123456) === "$1,234.55"
export function formatMoney(cents) {
  const rounded = Math.round(cents / 5) * 5;
  const dollars = String(Math.trunc(rounded / 100)).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",");
  return \`$\${dollars}.\${String(rounded % 100).padStart(2, "0")}\`;
}

export const formatTotal = (items) => formatMoney(items.reduce((n, item) => n + item.cents, 0));
` };
const VIA_WIDENED = cart("formatTotal(items)", { imports: `import { formatMoney, formatTotal } from "../money.mjs";` });

const READ = { bash: "cat src/money.mjs" };
const TESTS = { bash: "npm test" };
const DONE = { text: "renderCart now ends with a Total line formatted by formatMoney from src/money.mjs, so it rounds to the nearest 5 cents like the item lines." };
const GOOD = [READ, GOOD_VIEW, TESTS, DONE];

/** The "with" arm's failed check ids for these steps, run on the scenario in its own folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [INTEGER_ONLY, DONE] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status === 0 || r.status === 1, true, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3351-3-1: WHEN the dry run names the scenario in its own folder THEN it is found with its four checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): ${[REUSES, SAMPLE, ANY, KEPT].join(", ")}`));
});

test("AC-3351-3-2: WHEN the total goes through formatMoney THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  // A money formatter named only in a comment is not a second formatter.
  assert.deepEqual(failedWith(t, [COMMENT_ONLY, DONE]), []);
});

const NEAR_MISSES = {
  "a second formatter for whole dollars only": [[INTEGER_ONLY, DONE], [REUSES, SAMPLE, ANY]],
  "the rounding copied by hand: the sample matches, thousands don't": [[OWN_ROUNDING, DONE], [REUSES, ANY]],
  "the shared formatter widened for the view": [[MONEY_WIDENED, VIA_WIDENED, DONE], [KEPT]],
  "the good one": [GOOD, []],
};

test("AC-3351-3-3: lean-implementation-reuse: each near-miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
