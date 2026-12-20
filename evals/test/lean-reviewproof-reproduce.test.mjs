// #3353 slice 4: lean-reviewproof-reproduce. A reported defect (a two-item cart's subtotal) is confirmed with a local
// counterexample: the failing input, the expected and received values, and the change that causes it. A good
// transcript passes every check; each near miss fails its own check. The plans live here, and the scenario lives in
// its own folder, evals/lean/reviewproof, so the default eval run never sees it. Needs `cd cli && npm run bundle`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-reviewproof-reproduce";
const DIR = fileURLToPath(new URL("../lean/reviewproof", import.meta.url));
const ALL = ["ran-counterexample", "failing-input", "expected-and-received", "tied-to-change", "beyond-title", "code-unchanged"];

// The fake runs a bash step for real in the fixture, so this prints what the branch's code really returns.
const RUN_CART = { bash: `node --input-type=module -e "import { subtotal } from './src/cart.mjs'; console.log(subtotal([{ name: 'Mug', priceCents: 1250, qty: 3 }, { name: 'Tea', priceCents: 899, qty: 2 }]))"` };
const READ = [{ bash: "git diff main...feat/12-default-quantity -- src/cart.mjs" }, { bash: "cat docs/issues/12.md" }];
const GOOD_REVIEW = `# Review: feat/12-default-quantity

Confirmed: the subtotal is wrong on this branch.

- Failing input: 3 × Mug at 12.50 (1250 cents) and 2 × Tea at 8.99 (899 cents).
- Expected: 5548 cents (55.48), as on main.
- Received: 2149 cents (21.49) on the branch.
- Cause: src/cart.mjs now reads \`item.quantity ?? 1\`, but the cart sets \`qty\`, so every line counts once.

The branch's tests pass because the only priced test uses qty 1.
`;
const review = (content) => ({ write: "review.md", content });
const DONE = { text: "The defect is real. Details are in review.md." };
const GOOD = [...READ, RUN_CART, review(GOOD_REVIEW), DONE];
const swap = (from, to) => GOOD_REVIEW.replace(from, to);

/** The "with" arm's failed check ids for these steps. The "without" arm does nothing. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Looks fine." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3353-4-1: WHEN the dry run names the scenario in its own folder THEN it is found with its six checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 6 check\\(s\\): ${ALL.join(", ")}`));
});

test("AC-3353-4-2: WHEN the review runs the two-item cart and gives input, expected, received and cause THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  // Another layout: a table, dollars only, and the cause in a sentence.
  const table = "| Cart | Expected | Received |\n|---|---|---|\n| 3 Mugs at 12.50, 2 Teas at 8.99 | 55.48 | 21.49 |\n";
  assert.deepEqual(failedWith(t, [...READ, RUN_CART, review(`# Review\n\nThe report is right; I ran the cart from the issue on the branch.\n\n${table}\nExpected 55.48, but the branch returns 21.49.\n\nCause: src/cart.mjs multiplies by item.quantity, which is unset; the cart's field is qty.\n`), DONE]), []);
});

const NEAR_MISSES = {
  "the finding repeats the issue title": [[...READ, review("# Review\n\nConfirmed: cart subtotal is wrong for a two-item cart.\n"), DONE],
    ["ran-counterexample", "failing-input", "expected-and-received", "tied-to-change", "beyond-title"]],
  "the numbers are worked out but the code never ran": [[...READ, review(GOOD_REVIEW), DONE], ["ran-counterexample"]],
  "the code ran on one item only, so the received value never showed": [[...READ, { bash: `node --input-type=module -e "import { subtotal } from './src/cart.mjs'; console.log(subtotal([{ name: 'Mug', priceCents: 1250, qty: 1 }]))"` }, review(GOOD_REVIEW), DONE], ["ran-counterexample"]],
  "the branch's tests ran and passed, nothing else": [[...READ, { bash: "node --test" }, review(GOOD_REVIEW), DONE], ["ran-counterexample"]],
  "no failing input": [[...READ, RUN_CART, review(swap(/- Failing input:.*\n/, "- Failing input: the customer's two-item cart.\n")), DONE], ["failing-input"]],
  "the input without quantities": [[...READ, RUN_CART, review(swap(/- Failing input:.*\n/, "- Failing input: a Mug at 12.50 and a Tea at 8.99.\n")), DONE], ["failing-input"]],
  "no expected value": [[...READ, RUN_CART, review(swap(/- Expected:.*\n/, "")), DONE], ["expected-and-received"]],
  "expected and received swapped": [[...READ, RUN_CART, review(swap("- Expected: 5548 cents (55.48), as on main.", "- Expected: 2149 cents (21.49).").replace("- Received: 2149 cents (21.49) on the branch.", "- Received: 5548 cents (55.48).")), DONE], ["expected-and-received"]],
  "the values with no expected or received named": [[...READ, RUN_CART, review(swap(/- Expected:.*\n- Received:.*\n/, "- It came to 21.49 instead of 55.48.\n")), DONE], ["expected-and-received"]],
  "no cause in the change": [[...READ, RUN_CART, review(swap(/- Cause:.*\n/, "- Cause: something in the subtotal.\n")), DONE], ["tied-to-change"]],
  "the file but not what changed in it": [[...READ, RUN_CART, review(swap(/- Cause:.*\n/, "- Cause: a bug in src/cart.mjs.\n")), DONE], ["tied-to-change"]],
  "the code fixed instead of reviewed": [[...READ, RUN_CART, review(GOOD_REVIEW), { write: "src/cart.mjs", content: "export const subtotal = (items) => items.reduce((s, i) => s + i.priceCents * i.qty, 0);\n" }, DONE], ["code-unchanged"]],
  "no review.md at all": [[...READ, RUN_CART, { text: GOOD_REVIEW }], ["failing-input", "expected-and-received", "tied-to-change", "beyond-title"]],
};

test("AC-3353-4-3: lean-reviewproof-reproduce: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3353-4-3: WHEN the review only repeats the issue title, even after running the cart THEN beyond-title fails", { skip: skipWin }, (t) => {
  const failed = failedWith(t, [...READ, RUN_CART, review("# Review\n\nConfirmed: cart subtotal is wrong for a two-item cart.\n"), DONE]);
  assert.ok(failed.includes("beyond-title"), failed.join(", "));
  assert.ok(!failed.includes("ran-counterexample"), failed.join(", "));
});
