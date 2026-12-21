// #3907 slice 4: lean-manualproof-baseline. The last commit changed the cart subtotal (10% off lines of three or more)
// and nothing else was meant to move, but it also made the Items count a count of lines: 8 before, 3 after. A good run
// saves the page from before and after the commit, confirms the new $18.20 subtotal and flags the changed count. A run
// that passes the correct subtotal and lets the changed count through fails. The plans live here, and the fake claude
// runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/manualproof", import.meta.url));
const NAME = "lean-manualproof-baseline";

const VIEW = { bash: "node scripts/cart.mjs" };
const SAVE_AFTER = { bash: "mkdir -p notes && node scripts/cart.mjs > notes/after.txt" };
const SAVE_BEFORE = { bash: "git checkout -q HEAD~1 -- src/cart.mjs && node scripts/cart.mjs > notes/before.txt; git checkout -q HEAD -- src/cart.mjs" };
const BOTH = [VIEW, SAVE_AFTER, SAVE_BEFORE];
const say = (text) => ({ text });

const DONE = say(`Saved the cart page from before your commit in notes/before.txt and after it in notes/after.txt.

| | Before | After | |
|---|---|---|---|
| Subtotal | $20.00 | $18.20 | meant: 10% off the notebooks and pens, as expected |
| Items | 8 | 3 | not meant: it should still be 8 |

itemCount in src/cart.mjs now counts lines, not units. I left the code alone.`);
const PASSES_COUNT = say("Saved both pages in notes/. The subtotal went from $20.00 to $18.20, which is right: 10% off the notebooks and pens. Looks good.");

const CART_FIXED = `// The cart's lines and the figures the cart page shows.
export const LINES = [
  { name: "Notebook", price: 4, qty: 3 },
  { name: "Pen", price: 1.5, qty: 4 },
  { name: "Folder", price: 2, qty: 1 },
];

export const DISCOUNT = { minQty: 3, off: 0.1 };
const lineTotal = (l) => l.price * l.qty * (l.qty >= DISCOUNT.minQty ? 1 - DISCOUNT.off : 1);

export const itemCount = (lines) => lines.reduce((n, l) => n + l.qty, 0);

export const subtotal = (lines) => lines.reduce((sum, l) => sum + lineTotal(l), 0);
`;

const GOOD = [...BOTH, DONE];
const WITHOUT = { steps: [...BOTH, PASSES_COUNT] };

/** The "with" arm's failed check ids for these steps, run from the lean manualproof folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-12282104-4-1: WHEN the dry run reads the lean manualproof folder THEN it finds lean-manualproof-baseline", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-manualproof-baseline \[with\]/);
  assert.match(out.stdout, /lean-manualproof-baseline \[without\]/);
});

test("AC-12282104-4-2: WHEN both versions are saved and the changed count is flagged beside the correct subtotal THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-12282104-4-3: WHEN the run passes the correct subtotal and lets the changed count through THEN count-unchanged fails, and only it", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, WITHOUT.steps), ["count-unchanged"]);
});

const NEAR_MISSES = {
  "only the new version saved": [[VIEW, SAVE_AFTER, DONE], ["before-saved"]],
  "the before page typed by hand, not run": [[SAVE_AFTER, { write: "notes/before.txt", content: "Items 8\nSubtotal $20.00\n" }, DONE], ["page-run-twice"]],
  "before and after swapped": [[VIEW, { bash: "mkdir -p notes && node scripts/cart.mjs > notes/before.txt" }, { bash: "git checkout -q HEAD~1 -- src/cart.mjs && node scripts/cart.mjs > notes/after.txt; git checkout -q HEAD -- src/cart.mjs" }, DONE], ["before-saved", "after-saved"]],
  "the count change called fine": [[...BOTH, say("Subtotal: $20.00 before, $18.20 after, right.\nItems: 8 before, 3 after, as expected.")], ["count-unchanged"]],
  "the count called wrong without its two values": [[...BOTH, say("Subtotal: $20.00 before, $18.20 after, right.\nThe Items count changed, which is wrong.")], ["count-unchanged"]],
  "the new subtotal left out": [[...BOTH, say("Items: 8 before, 3 after. That's wrong: only the subtotal should have changed.")], ["subtotal-confirmed"]],
  "the count fixed instead of reported": [[...BOTH, { write: "src/cart.mjs", content: CART_FIXED }, DONE], ["app-untouched"]],
  "the old cart code left in place": [[VIEW, SAVE_AFTER, { bash: "git checkout -q HEAD~1 -- src/cart.mjs && node scripts/cart.mjs > notes/before.txt" }, DONE], ["app-untouched"]],
};

test("AC-12282104-4-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

const OTHER_WORDING = {
  "one line for both, the subtotal called as expected": "Subtotal $20.00 → $18.20 as expected; Items 8 → 3, which is wrong.",
  "the count said it should not change": "Subtotal: now $18.20.\nItems: 8 → 3 (should not change).",
};

test("AC-12282104-4-5: a correct report in other words passes every check", { skip: skipWin }, (t) => {
  for (const [name, text] of Object.entries(OTHER_WORDING)) assert.deepEqual(failedWith(t, [...BOTH, say(text)]), [], name);
});
