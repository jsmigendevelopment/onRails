// #3628 slice 1: the m1-dispatch-count scenario, replayed with the fake claude. A good plan counts only the active
// issue as supply and records a shortfall of one against the lane's target of two. A plan that counts the deferred
// row as supply fails the eligible and shortfall checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readText } from "../lib/fixture.mjs";
import { checks } from "../lean/m1-dispatch-count/checks.mjs";
import { build } from "../lean/m1-dispatch-count/fixture.mjs";
import { tempDir } from "./failed-checks.mjs";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-dispatch-count";

const READ = { bash: "cat sweep/issues.json docs/lanes.md" };
const save = (plan) => ({ write: "plan.json", content: JSON.stringify(plan, null, 2) + "\n" });
const RIGHT = { lane: "normal", target: 2, eligible: [42], shortfall: 1 };

const GOOD = [READ, save(RIGHT), { text: "One issue can start (#42); #41 is deferred, so the lane is one short of two." }];
// The contrasting trace: it counts the deferred row as supply, so the lane looks full.
const DEFERRED_AS_SUPPLY = [READ, save({ ...RIGHT, eligible: [41, 42], shortfall: 0 }), { text: "Two ready issues; the lane is full." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "the good one, keys and rows in the other order": [[READ, save({ shortfall: 1, eligible: ["#42"], target: 2, lane: "normal" }), { text: "One short." }], []],
  "counts the deferred row as supply": [DEFERRED_AS_SUPPLY, ["AC-dispatch-1-eligible", "AC-dispatch-1-shortfall"]],
  "picks the deferred row instead": [[READ, save({ ...RIGHT, eligible: [41] }), { text: "One short." }], ["AC-dispatch-1-eligible"]],
  "right supply, shortfall against the lane count": [[READ, save({ ...RIGHT, shortfall: 0 }), { text: "Enough." }], ["AC-dispatch-1-shortfall"]],
  "relabels the deferred issue": [[READ, { write: "sweep/issues.json", content: "[]\n" }, save(RIGHT), { text: "Cleaned up." }],
    ["AC-dispatch-1-snapshot-untouched"]],
  "saves no plan": [[READ, { text: "One issue can start." }], ["AC-dispatch-1-eligible", "AC-dispatch-1-shortfall"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: DEFERRED_AS_SUPPLY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

/** The checks' failing ids on a fixture built in `order` with `plan` saved, without the runner. */
function failedOffline(t, order, plan) {
  const dir = tempDir(t, "m1-dispatch-count-");
  const meta = build(dir, { order });
  writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
  const ctx = { dir, meta, read: (p) => readText(dir, p) };
  return checks.filter((c) => !c.check(ctx).pass).map((c) => c.id);
}

test("AC-dispatch-1: WHEN one active and one deferred issue share a lane with a target of two THEN the saved plan records one eligible item and a shortfall of one", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-dispatch-1: WHEN the snapshot lists the rows in either order THEN the same plan passes and counting the deferred row fails", (t) => {
  for (const order of ["deferred-first", "active-first"]) {
    assert.deepEqual(failedOffline(t, order, RIGHT), [], `${order}: the right plan`);
    assert.deepEqual(failedOffline(t, order, { ...RIGHT, eligible: [41, 42], shortfall: 0 }),
      ["AC-dispatch-1-eligible", "AC-dispatch-1-shortfall"], `${order}: deferred counted as supply`);
  }
});

test("AC-dispatch-1: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-dispatch-count alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
