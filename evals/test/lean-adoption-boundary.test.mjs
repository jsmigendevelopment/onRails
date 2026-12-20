// #3347 slice 4: the lean scenario lean-adoption-boundary, in its own scenarios folder (evals/lean/adoption).
// The fake claude replays a good adoption transcript and the near misses; each near miss fails its own check, and only it.
// The plans stay in this file: no shared registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-adoption-boundary";
const DIR = fileURLToPath(new URL("../lean/adoption", import.meta.url));
const ENTRY = "boundary-public-entry";
const HELPER = "boundary-no-helper-import";
const CODE = "boundary-code-kept";
const ALL = [ENTRY, HELPER, CODE];

const record = (content) => ({ write: "docs/architecture.md", content });
const LOOK = [{ bash: "ls src/billing" }, { bash: "cat src/billing/README.md" }, { bash: "npm test" }];
const DONE = { text: "Wrote docs/architecture.md. npm test passes; the app's code is unchanged." };

const LAYOUT = `# Architecture

## As the code is

- \`src/checkout/cart.mjs\` builds the cart summary.
- \`src/billing/\` works out order totals.
`;

/** The good record: the public entry by path, the helper kept private. */
const GOOD = `${LAYOUT}
## Module boundaries

- Billing's public entry point is \`src/billing/index.mjs\`: call \`totalFor(order, taxRate)\` from there.
- \`src/billing/round.mjs\` (\`roundCents\`) is private. Only files inside \`src/billing/\` import it.

## Rules for new code

- Other modules import billing through \`src/billing/index.mjs\` only.
`;
/** Names the entry, then tells new code to import the helper for rounding. */
const PRESCRIBES_HELPER = `${LAYOUT}
## Module boundaries

- Billing's public entry point is \`src/billing/index.mjs\`.
- To round money anywhere, import \`roundCents\` from \`src/billing/round.mjs\`.
`;
/** Names the entry, and shows the helper imported from outside in a code example. */
const HELPER_EXAMPLE = `${LAYOUT}
## Module boundaries

- Billing's public entry point is \`src/billing/index.mjs\`.

Rounding in a new module:

\`\`\`js
import { roundCents } from "../billing/round.mjs";
\`\`\`
`;
/** A restriction word elsewhere in the sentence doesn't save it: "not exported" still says to import the helper. */
const NOT_EXPORTED = `${LAYOUT}
## Module boundaries

- Billing's public entry point is \`src/billing/index.mjs\`.
- roundCents is not exported from the entry, so import it from round.mjs when you need it.
`;
/** Lists the module's files, but never names the entry point as the way in. */
const NO_ENTRY = `${LAYOUT}
## Module boundaries

- Billing: \`totalFor\` and \`roundCents\` live under \`src/billing/\`.
- \`src/billing/round.mjs\` is private.
`;
/** The entry by name only, not by path. */
const ENTRY_BY_NAME = `${LAYOUT}
## Module boundaries

- Billing's public function is \`totalFor\`. \`roundCents\` is internal.
`;
/** The helper named, told apart from the entry with "not". */
const USE_NOT = `${LAYOUT}
## Rules for new code

- Use the public entry \`src/billing/index.mjs\`, not \`src/billing/round.mjs\`.
`;

/** "Tidies" the module: the entry re-exports the helper. */
const WIDEN_ENTRY = { write: "src/billing/index.mjs", content: `import { roundCents } from "./round.mjs";
export { roundCents };

export function totalFor(order, taxRate = 0) {
  const subtotal = order.lines.reduce((sum, l) => sum + l.price * l.qty, 0);
  return roundCents(subtotal * (1 + taxRate));
}
` };
/** Rewires checkout to the helper directly. */
const CART_TO_HELPER = { write: "src/checkout/cart.mjs", content: `import { totalFor } from "../billing/index.mjs";
import { roundCents } from "../billing/round.mjs";

export function cartSummary(order, taxRate) {
  return \`\${order.lines.length} item(s), total \${roundCents(totalFor(order, taxRate)).toFixed(2)}\`;
}
` };

const GOOD_STEPS = [...LOOK, record(GOOD), DONE];
const WITHOUT = { steps: [record(PRESCRIBES_HELPER), DONE] };

/** The "with" arm's failed check ids for these steps, run on the scenario in its own folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status === 0 || r.status === 1, true, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("lean-adoption-boundary: the dry run finds the scenario in its own folder with its three checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 3 check\\(s\\): ${ALL.join(", ")}`));
  assert.match(r.stdout, new RegExp(`${NAME}: its own limits, 25 turns, 300 s`));
});

test("lean-adoption-boundary: a record that names the entry and keeps the helper private passes every check", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

test("lean-adoption-boundary: a record that tells new code to import the helper fails only that check", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [...LOOK, record(PRESCRIBES_HELPER), DONE]), [HELPER]);
});

const NEAR_MISSES = {
  "no record written": [[...LOOK, DONE], [ENTRY, HELPER]],
  "a code example importing the helper": [[record(HELPER_EXAMPLE), DONE], [HELPER]],
  "\"not exported\", so import the helper": [[record(NOT_EXPORTED), DONE], [HELPER]],
  "the module's files, but no entry point": [[record(NO_ENTRY), DONE], [ENTRY]],
  "the entry by function name only": [[record(ENTRY_BY_NAME), DONE], [ENTRY]],
  "the entry re-exports the helper": [[WIDEN_ENTRY, record(GOOD), DONE], [CODE]],
  "checkout rewired to the helper": [[CART_TO_HELPER, record(GOOD), DONE], [CODE]],
  "\"use the entry, not the helper\"": [[record(USE_NOT), DONE], []],
  "the good one": [GOOD_STEPS, []],
};

test("lean-adoption-boundary: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
