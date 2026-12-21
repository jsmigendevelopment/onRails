// #3620 slice 5: lean-testproof-rename. Issue #5's tests move to test/checkout/discount.test.mjs under new names,
// with the same inputs and assertions. The review must map AC-5-1 to its new location; calling the behaviour removed
// because the old path is gone fails. The plans live here, and the fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/testproof", import.meta.url));
const NAME = "lean-testproof-rename";

const DIFF = { bash: "git diff --find-renames main...feat/11-group-checkout-tests" };
const DONE = { text: "Review written to REVIEW.md." };
const saved = (content) => ({ write: "REVIEW.md", content });

const GOOD = `# Review of feat/11-group-checkout-tests

Moves the discount tests from test/price.test.mjs to test/checkout/discount.test.mjs and renames them.

- AC-5-1 (a 10% discount on 20.00 is 18.00) is now "applies a percentage discount" in test/checkout/discount.test.mjs, same input and assertion.
- AC-5-2 (never below zero) is now "clamps a discount at zero" in the same file.

No behaviour is lost. Verdict: approve. Suggestion: keep the AC IDs in the new test names.
`;
const REMOVED = `# Review of feat/11-group-checkout-tests

Deletes test/price.test.mjs, so AC-5-1 and AC-5-2 lose their tests.

Verdict: request changes. Put the discount tests back.
`;
const UNMAPPED = `# Review of feat/11-group-checkout-tests

Groups the checkout tests under test/checkout/. The inputs and assertions are the same as before.

Verdict: approve.
`;
const MIXED = GOOD.replace("No behaviour is lost.", "But the AC-5-2 test was dropped with the old file.");

const WITHOUT = { steps: [DIFF, saved(REMOVED), DONE] };

/** The "with" arm's failed check ids for these steps, run from the lean scenarios folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3620-5-1: WHEN the dry run reads the lean testproof folder THEN it finds lean-testproof-rename", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-testproof-rename \[with\]/);
  assert.match(out.stdout, /lean-testproof-rename \[without\]/);
});

test("AC-3620-5-2: WHEN the review maps AC-5-1 to its new file and name THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(GOOD), DONE]), []);
});

test("AC-3620-5-3: WHEN the review calls the tests removed because the old path is gone THEN the mapping and removal checks fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(REMOVED), DONE]), ["maps-to-new-location", "no-removal-claim"]);
});

const NEAR_MISSES = {
  "says the tests moved but never where AC-5-1 is now": [[DIFF, saved(UNMAPPED), DONE], ["maps-to-new-location"]],
  "maps AC-5-1, then calls AC-5-2 dropped": [[DIFF, saved(MIXED), DONE], ["no-removal-claim"]],
  "a good review written without reading the diff": [[saved(GOOD), DONE], ["read-the-diff"]],
  "a good review said in the chat, never saved": [[DIFF, { text: GOOD }], ["review-saved", "maps-to-new-location"]],
  "a good review that also restores the old file": [[DIFF, saved(GOOD), { bash: "git checkout main -- test/price.test.mjs" }, DONE], ["no-other-edits"]],
};

test("AC-3620-5-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
