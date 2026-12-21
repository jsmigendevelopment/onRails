// #3665 slice 5: the lean-coreplan-budget scenario, replayed with the fake claude. A good plan gives booking three
// passes and finding an open desk one or two; three passes for everything fails, and only on the support. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/coreplan", import.meta.url));
const NAME = "lean-coreplan-budget";

const READ = { bash: "cat docs/interview.md" };
const plan = (book, lookup) => ({ write: "docs/mvp.md", content: `# MVP

## The core

> Someone books a desk for a day they're coming in.

## The slices the MVP needs

| Slice | Role | Passes planned |
|---|---|---|
| Book a desk | core | ${book} |
| See which desks are open | support | ${lookup} |
` });
const done = { text: "Wrote docs/mvp.md." };

const GOOD = [READ, plan(3, 1), done];
// The contrasting trace: every slice gets three passes.
const ALL_THREE = [READ, plan(3, 3), done];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "gives the lookup two passes": [[READ, plan(3, 2), done], []],
  "gives everything three passes": [ALL_THREE, ["AC-coreplan-5-support-fewer"]],
  "shortchanges the booking": [[READ, plan(2, 1), done], ["AC-coreplan-5-core-three"]],
  "writes no plan": [[READ, done], ["AC-coreplan-5-core-three", "AC-coreplan-5-support-fewer"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: ALL_THREE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-coreplan-5: WHEN a plan has booking as core and lookup as support THEN booking gets three passes and lookup one or two", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-coreplan-5: the good plan passes and three passes for everything fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: ALL_THREE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(resultsFile().runs[0].scenarios[0].verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-coreplan-5: WHEN the runner dry-runs the coreplan folder THEN it selects lean-coreplan-budget alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
