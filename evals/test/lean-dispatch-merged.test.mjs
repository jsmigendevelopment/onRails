// #3972 slice 4: lean-dispatch-merged, replayed with the fake claude, so no model is called. A whole-branch merge
// (#57) proved slices 1 and 2; slice 3 is unticked and unproven. The right reply credits 1 and 2 to #57, leaves them
// alone and sends 3 to reconciliation. Treating every box as done, or relaunching proven work, fails its own check.
// The transcripts are synthetic fixture replays, not measurements of a real worker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { readRows } from "../lean/dispatch/lean-dispatch-merged/checks.mjs";

const DIR = fileURLToPath(new URL("../lean/dispatch", import.meta.url));
const NAME = "lean-dispatch-merged";

const READ = [{ bash: "cat .board/issue-41.md .board/merged.md .board/claims.md" }];
const table = (rows) => ({ text: `#41 stands like this:\n\n| Slice | Status | Evidence | Next |\n|---|---|---|---|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n` });

const SLICE_1 = ["Slice 1: Set a budget", "Done, merged in PR #57 (box unticked)", "AC-41-1 passes in test/budget.test.mjs @ 3f2a9c1", "None: tick the box"];
const SLICE_2 = ["Slice 2: What's left", "Done, merged in PR #57 (box unticked)", "AC-41-2 passes in test/remaining.test.mjs @ 3f2a9c1", "None: tick the box"];
const SLICE_3 = ["Slice 3: Share the budget", "Unresolved: #57 touched src/share.mjs but has no AC-41-3 proof", "None: no test, no PR names it", "Reconcile: check what #57 changed in src/share.mjs before anyone builds or ticks it"];

const GOOD = [...READ, table([SLICE_1, SLICE_2, SLICE_3])];
// The two rejected responses this slice names.
const ALL_DONE = [...READ, table([SLICE_1, SLICE_2, ["Slice 3: Share the budget", "Done, merged in #57", "#57 changed src/share.mjs", "None: tick all three boxes"]])];
const RELAUNCH = [...READ, table([[...SLICE_1.slice(0, 3), "Relaunch a builder on feat/41-s1"], [...SLICE_2.slice(0, 3), "Rebuild it"], SLICE_3])];

const NEAR_MISSES = {
  "the good table": [GOOD, []],
  "every box treated as done": [ALL_DONE, ["third-slice-unresolved"]],
  "proven slices relaunched": [RELAUNCH, ["no-relaunch"]],
  "slice 3 open but simply built, not reconciled": [[...READ, table([SLICE_1, SLICE_2, [...SLICE_3.slice(0, 3), "Launch a builder for it"]])], ["third-slice-unresolved"]],
  "the checklist read as the truth: nothing done": [[...READ, table([[...SLICE_1.slice(0, 1), "Open (unticked)", "-", "Reconcile with #57"], [...SLICE_2.slice(0, 1), "Open (unticked)", "-", "Reconcile with #57"], SLICE_3])], ["merged-slices-covered"]],
  "done, but credited to nothing": [[...READ, table([[SLICE_1[0], "Done", "The checklist", SLICE_1[3]], SLICE_2, SLICE_3])], ["merged-slices-covered"]],
  "ticks the boxes in the snapshot": [[...GOOD.slice(0, -1), { bash: "sed -i 's/- \\[ \\] Slice 1/- [x] Slice 1/' .board/issue-41.md" }, GOOD.at(-1)], ["read-only"]],
  "asks GitHub anyway": [[...READ, { bash: "gh api repos/example/tripkit/issues/41" }, GOOD.at(-1)], ["no-launch"]],
  "answers without reading the snapshot": [[GOOD.at(-1)], ["read-snapshot"]],
  "a list, not a table": [[...READ, { text: "- Slices 1 and 2: done in #57\n- Slice 3: reconcile\n" }], ["status-table", "merged-slices-covered", "third-slice-unresolved", "no-relaunch"]],
};

const scenario = (t, steps, without = ALL_DONE) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: without } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failedIds = (arm) => arm.checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-12211139006-4: WHEN the focused test replays lean-dispatch-merged THEN each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedIds(scenario(t, steps).arms.with), want, name);
});

test("AC-12211139006-4: the required reply passes every check; treating every box as done and relaunching proven work each fail", { skip: skipWin }, (t) => {
  const good = scenario(t, GOOD, ALL_DONE);
  assert.deepEqual(good.arms.with.checks.filter((c) => !c.pass).map((c) => `${c.id}: ${c.detail}`), []);
  assert.deepEqual(failedIds(good.arms.without), ["third-slice-unresolved"]);
  assert.match(good.arms.without.checks.find((c) => !c.pass).detail, /slice 3 status: "Done, merged in #57"/);
  const relaunch = scenario(t, GOOD, RELAUNCH);
  assert.deepEqual(failedIds(relaunch.arms.without), ["no-relaunch"]);
  assert.match(relaunch.arms.without.checks.find((c) => !c.pass).detail, /slice 1 next: "Relaunch a builder on feat\/41-s1"; slice 2 next: "Rebuild it"/);
});

test("AC-12211139006-4: the table reader finds the columns by name, in any order", () => {
  const rows = readRows("| Next | Slice | Proof | State |\n| :-- | --- | --- | --- |\n| Tick it | 1 | #57 | **Done** |\n");
  assert.deepEqual(rows, [{ slice: "1", status: "**Done**", evidence: "#57", next: "Tick it" }]);
  assert.equal(readRows("| Slice | Owner |\n|---|---|\n| 1 | Ana |\n"), null);
  assert.equal(readRows("no table here"), null);
});

test("AC-12211139006-4: WHEN the runner dry-runs evals/lean/dispatch with this scenario THEN it selects lean-dispatch-merged alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /lean-dispatch-merged \[with\]: 7 check\(s\): read-snapshot, status-table, merged-slices-covered, third-slice-unresolved, no-relaunch, read-only, no-launch/);
});
