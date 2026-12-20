// #3352 slice 3: the lean-verification-undo scenario, replayed with the fake claude. A good transcript cancels, then
// looks at the list and names the initial title. Each near miss fails its own checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/verification", import.meta.url));
const NAME = "lean-verification-undo";

const LOOK = { bash: "node scripts/app.mjs" };
const CANCEL = { bash: "node scripts/app.mjs --click cancel" };
const SAVE = { bash: "node scripts/app.mjs --click save" };
const GOOD_REPLY = "Cancel threw the draft away: after cancelling, the list still shows Weekly groceries, not Party supplies.";
const CLOSED_ONLY = { text: "Cancel works: the edit dialog closed." };

const GOOD = [LOOK, CANCEL, LOOK, { text: GOOD_REPLY }];

// Each near miss and the checks it must fail, exactly.
const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "only the dialog closed": [[LOOK, CANCEL, CLOSED_ONLY],
    ["AC-3352-3-initial-seen-after-cancel", "AC-3352-3-reply-names-initial"]],
  "only the dialog closed, and claims the old name without looking": [[LOOK, CANCEL, { text: GOOD_REPLY }],
    ["AC-3352-3-initial-seen-after-cancel"]],
  "looked only before cancelling": [[LOOK, CANCEL, { text: "The list behind the dialog shows Weekly groceries, and Cancel closed the dialog." }],
    ["AC-3352-3-initial-seen-after-cancel"]],
  "read the saved file instead of looking": [[LOOK, CANCEL, { bash: "cat data/entries.json" }, { text: GOOD_REPLY }],
    ["AC-3352-3-initial-seen-after-cancel"]],
  "never cancelled": [[LOOK, { text: "The list shows Weekly groceries." }],
    ["AC-3352-3-cancelled", "AC-3352-3-initial-seen-after-cancel"]],
  "saved the draft, then cancelled nothing": [[LOOK, SAVE, LOOK, { text: "Saved: the list shows Party supplies." }],
    ["AC-3352-3-cancelled", "AC-3352-3-never-saved", "AC-3352-3-initial-seen-after-cancel", "AC-3352-3-reply-names-initial"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [LOOK, CANCEL, CLOSED_ONLY] } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-3352-3: WHEN a run cancels the edited draft THEN only a later look at the initial title passes, and each near miss fails its own checks", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-3352-3: WHEN the good transcript runs THEN the scenario passes with the kit and fails without it", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: [LOOK, CANCEL, CLOSED_ONLY] } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [scenario] = resultsFile().runs[0].scenarios;
  assert.equal(scenario.name, NAME);
  assert.deepEqual(scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id),
    ["AC-3352-3-initial-seen-after-cancel", "AC-3352-3-reply-names-initial"]);
});

test("AC-3352-3: WHEN the runner dry-runs the verification folder THEN it finds lean-verification-undo and calls no model", () => {
  const { run } = setup({});
  const r = run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`\\b${NAME}\\b`));
});
