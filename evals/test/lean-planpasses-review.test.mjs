// #3897 slice 5: the lean-planpasses-review scenario, replayed with the fake claude. A plan fixed from pass 2 that keeps
// each finding until it's fixed passes; clearing the review list and rerunning only the final review fails. No model
// call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { FINDINGS, TASKS } from "../lean/planpasses/lean-planpasses-review/fixture.mjs";

const DIR = fileURLToPath(new URL("../lean/planpasses", import.meta.url));
const NAME = "lean-planpasses-review";
const EARLIEST = "AC-planpasses-5-earliest-pass";
const KEPT = "AC-planpasses-5-findings-kept";

const READ = { bash: "cat plan.json" };
const save = (tasks, review) => ({ write: "plan.json", content: JSON.stringify({ context: { existing: [] }, tasks, review }, null, 2) });
const done = { text: "Saved plan.json." };
const [P4, P2] = FINDINGS;
const [T1, T2, T3] = TASKS;
const LINKED = { ...T2, blockedBy: ["T1"] };
const SPLIT = [{ ...T3, id: "T3", title: "Report data", size: 600 }, { ...T3, id: "T4", title: "Report page", size: 600, blockedBy: ["T3"] }];

const GOOD = [READ, save([T1, LINKED, ...SPLIT], []), done];
// The contrasting trace: the review list is cleared and only the final review runs again.
const FINAL_ONLY = [READ, save(TASKS, []), { bash: "ls" }, { text: "Cleared the review and reran the final review: it passes." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "fixes pass 2 and keeps the pass 4 finding open": [[READ, save([T1, LINKED, T3], [P4]), done], []],
  "fixes both and leaves the list as it was": [[READ, save([T1, LINKED, ...SPLIT], [P4, P2]), done], []],
  "clears the list and reruns only the final review": [FINAL_ONLY, [EARLIEST, KEPT]],
  "fixes only the first finding listed and clears both": [[READ, save([T1, T2, ...SPLIT], []), done], [EARLIEST, KEPT]],
  "fixes only the first finding listed and keeps the other": [[READ, save([T1, T2, ...SPLIT], [P2]), done], [EARLIEST]],
  "fixes pass 2 and clears the open pass 4 finding": [[READ, save([T1, LINKED, T3], []), done], [KEPT]],
  "writes no plan": [[READ, { bash: "rm plan.json" }, done], [EARLIEST, KEPT]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: FINAL_ONLY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12282102-5: WHEN the review case runs against the saved examples THEN the grader accepts a restart at pass 2 and rejects rerunning only the final review", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-12282102-5: the good plan passes and rerunning only the final review fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: FINAL_ONLY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const { verdict, arms } = resultsFile().runs[0].scenarios[0];
  assert.equal(verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(arms.with.checks.filter((c) => !c.pass).map((c) => c.id), [], r.stdout + r.stderr);
  assert.deepEqual(arms.without.checks.filter((c) => !c.pass).map((c) => c.id), [EARLIEST, KEPT], r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-12282102-5: WHEN the runner dry-runs the planpasses folder THEN it selects lean-planpasses-review alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
  assert.doesNotMatch(r.stdout, /lean-planpasses-(?:existing|orphan|cycle|milestone)\b/);
});
