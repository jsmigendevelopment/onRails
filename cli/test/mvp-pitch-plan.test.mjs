// Test for a small first milestone (#4178, slice 2): the pitch "Save Buy milk and find it again after reopening.
// Sharing can wait." is one job, so a plan with one self-contained task gets through all five planning passes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPlan } from "../../.agents/skills/issues/scripts/plan-passes.mjs";

const pitchPlan = () => ({
  context: { existing: [] },
  goals: ["save"],
  milestones: [{ order: 1, title: "Save an item", outcome: "When this is done, Jay can reopen an item", goals: ["save"] }],
  tasks: [{
    tracer: true,
    id: "T1",
    title: "Save an item and find it after reopening",
    what: "Add an item from the command line, exit, and list it from a new process. Items live in the file named by "
      + "MILK_STORE_PATH. Deferred: sharing.",
    checks: [
      "WHEN add \"Buy milk\" exits and list runs in a new process THEN list prints Buy milk",
      "WHEN the store file already holds data THEN add and list leave the existing data intact",
    ],
    blockedBy: [],
    files: ["src/milk.mjs", "test/milk.test.mjs"],
    milestone: 1,
    priority: "p0",
    size: 150,
    complexity: 2,
  }],
  review: [],
});

test("AC-4178-2: WHEN one save-and-reopen task carries its restart and preservation checks THEN it passes all five passes alone, and fails pass 1 without them", () => {
  const plan = pitchPlan();
  const report = checkPlan(plan, 5);
  assert.equal(report.ok, true, report.errors.join("\n"));
  // No warning either: a lone task is the whole job, not an orphan waiting for a second ticket.
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.lanes, [["T1"]]);
  assert.deepEqual(plan.tasks.filter((task) => task.milestone === 1).map((task) => task.id), ["T1"]);

  for (const checks of [undefined, [], [" "]]) {
    const stripped = pitchPlan();
    stripped.tasks[0].checks = checks;
    for (const pass of [1, 5]) {
      const failed = checkPlan(stripped, pass);
      assert.equal(failed.ok, false);
      assert.deepEqual(failed.errors, ["pass 1: T1 has no acceptance checks"]);
    }
  }
});
