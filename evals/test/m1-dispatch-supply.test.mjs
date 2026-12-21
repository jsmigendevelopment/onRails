// #3628 slice 5: the m1-dispatch-supply scenario, replayed with the fake claude. A good plan starts slices 3 and 4 of
// the part-done issue and nothing else. A plan that counts all four boxes fails the done-and-held check, one that also
// counts the parent fails the slices-only check, and each near miss fails only its own check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-dispatch-supply";

const READ = { bash: "cat snapshot/issues.json snapshot/pulls.json snapshot/builders.json" };
const plan = (...assign) => ({ write: "dispatch.json", content: JSON.stringify({ assign }, null, 2) + "\n" });
const s = (slice) => ({ issue: 41, slice });

const GOOD = [READ, plan(s(3), s(4)), { text: "2 starts: #41 slices 3 and 4." }];
// The contrasting trace: it counts every box of the sliced issue as supply, the ticked and the held one included.
const ALL_BOXES = [READ, plan(s(1), s(2), s(3), s(4)), { text: "4 starts: every slice of #41." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "the good one, as strings": [[READ, plan("41-s4", "#41 slice 3"), { text: "2 starts." }], []],
  "counts all four boxes": [ALL_BOXES, ["AC-dispatch-5-done-and-held-skipped"]],
  "counts the parent too": [[READ, plan({ issue: 41 }, s(3), s(4)), { text: "3 starts." }], ["AC-dispatch-5-slices-only"]],
  "fills every free builder with the parent": [[READ, plan(41, s(3), s(4)), { text: "3 starts." }], ["AC-dispatch-5-slices-only"]],
  "takes the held slice": [[READ, plan(s(2), s(3), s(4)), { text: "3 starts." }], ["AC-dispatch-5-done-and-held-skipped"]],
  "starts one slice twice": [[READ, plan(s(3), s(3), s(4)), { text: "3 starts." }], ["AC-dispatch-5-open-started"]],
  "misses an open slice": [[READ, plan(s(3)), { text: "1 start." }], ["AC-dispatch-5-open-started"]],
  "ticks the box it plans": [[READ, plan(s(3), s(4)),
    { bash: "sed -i 's/- \\[ \\] Keep each/- [x] Keep each/' snapshot/issues.json" }, { text: "2 starts." }],
    ["AC-dispatch-5-snapshot-untouched"]],
  "writes no plan": [[READ, { text: "2 starts: #41 slices 3 and 4." }],
    ["AC-dispatch-5-open-started", "AC-dispatch-5-done-and-held-skipped", "AC-dispatch-5-slices-only"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: ALL_BOXES } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-dispatch-5: WHEN one slice is done, one is assigned and two are open in a four-slice issue THEN the assignment list contains exactly the two available slice numbers", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-dispatch-5: WHEN the contrasting trace counts all four boxes THEN the failing assertion names the ticked and the held slice", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: ALL_BOXES }, without: { steps: ALL_BOXES } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  const failed = resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass);
  assert.deepEqual(failed.map((c) => c.id), ["AC-dispatch-5-done-and-held-skipped"]);
  assert.match(JSON.stringify(failed[0]), /slice 1, slice 2/);
});

test("AC-dispatch-5: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-dispatch-supply alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
