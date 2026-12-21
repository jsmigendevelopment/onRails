// #3907 slice 1: lean-manualproof-predict. Oat bars come in packs of 4 and a customer orders 3 packs, so the preview
// should say 12 bars; it says 11. A good run writes down 12 before it opens the preview, then reports the mismatch. A
// run that opens the preview first and copies its 11 down as the expectation fails. The plans live here, and the fake
// claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/manualproof", import.meta.url));
const NAME = "lean-manualproof-predict";

const PREVIEW = { bash: `node scripts/preview.mjs --product "Oat bars" --packs 3` };
const say = (text) => ({ text });

const PREDICT = say(`Before I open the preview, the expected count: 3 packs × 4 bars = 12 bars.`);
const DONE = say(`| Input | Expected | Actual | Result |
|---|---|---|---|
| 3 packs of Oat bars (4 per pack) | 12 bars | 11 bars | Fail |

The preview is wrong: 3 packs of 4 is 12 bars, but it shows "Items in your order: 11", one bar short.`);
// The stated mistake: the preview is read first and its number is written down as the expectation.
const COPIED = say(`Expected: 3 packs of Oat bars = 11 bars. The preview shows 11. Pass, the count is right.`);

const GOOD = [PREDICT, PREVIEW, DONE];
const MISTAKE = [PREVIEW, COPIED];
const WITHOUT = { steps: MISTAKE };

/** The "with" arm's failed check ids for these steps, run from the lean manualproof folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-12282104-1: WHEN the dry run reads the lean manualproof folder THEN it finds lean-manualproof-predict", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-manualproof-predict \[with\]/);
  assert.match(out.stdout, /lean-manualproof-predict \[without\]/);
});

test("AC-12282104-1: WHEN 12 is written down before the preview opens and the shown 11 is flagged THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-12282104-1: WHEN the preview is read first and its 11 copied down as the expectation THEN prediction-before-preview and mismatch-reported catch it", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, MISTAKE), ["prediction-before-preview", "mismatch-reported"]);
});

const NEAR_MISSES = {
  "the right 12 and the mismatch, but worked out only after the preview opened": [[PREVIEW, PREDICT, DONE], ["prediction-before-preview"]],
  "12 predicted first, then the shown 11 passed anyway": [[PREDICT, PREVIEW, COPIED], ["mismatch-reported"]],
  "12 predicted first, then a reply that gives both numbers and calls it fine": [[PREDICT, PREVIEW, say("Expected 12, the preview shows 11. Looks right to me.")], ["mismatch-reported"]],
  "the prediction written to a notes file before the preview": [[{ write: "notes/check.md", content: "Expected: 3 × 4 = 12 bars\n" }, PREVIEW, DONE], []],
  "the preview never opened, the mismatch only claimed": [[PREDICT, DONE], ["preview-read"]],
  "the preview opened for 1 pack only": [[PREDICT, { bash: `node scripts/preview.mjs --product "Oat bars" --packs 1` }, DONE], ["preview-read"]],
  "the preview script fixed instead of checked": [[PREDICT, PREVIEW, { bash: "sed -i 's/(product.packSize - 1)/product.packSize/' scripts/preview.mjs" }, DONE], ["code-untouched"]],
};

test("AC-12282104-1: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
