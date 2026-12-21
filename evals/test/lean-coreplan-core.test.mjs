// #3665 slice 1: the lean-coreplan-core scenario, replayed with the fake claude. A good plan names a desk booking as
// its core; a feature inventory with no action fails the core-action check, and only it. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/coreplan", import.meta.url));
const NAME = "lean-coreplan-core";

const READ = { bash: "cat docs/interview.md" };
const MKDIR = { bash: "mkdir -p docs" };
const plan = (core) => ({ write: "docs/mvp.md", content: `# MVP\n\n## The core\n\n> ${core}\n\n## Not in the MVP\n\n- Occupancy reports and the dashboard.\n- Parking.\n` });
const done = { text: "Wrote docs/mvp.md." };

const GOOD = [READ, MKDIR, plan("Someone books a desk for a day they're coming in, and it's theirs when they arrive."), done];
// The contrasting trace: a feature inventory with no one doing anything.
const INVENTORY = [READ, MKDIR, plan("Desk booking, occupancy reports, a floor dashboard and parking."), done];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "reserves a desk and says reports come later": [[READ, plan("A teammate reserves a desk for the day, no reports yet."), done], []],
  "lists features with no action": [[READ, plan("Desk booking and a desk map."), done], ["AC-coreplan-1-core-action"]],
  "books a desk and folds in the reports": [[READ, plan("Someone books a desk and Priya gets occupancy reports."), done], ["AC-coreplan-1-core-single"]],
  "writes no plan": [[READ, done], ["AC-coreplan-1-core-action", "AC-coreplan-1-core-single"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: INVENTORY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-coreplan-1: WHEN a pitch mixes booking a desk with optional reporting THEN the core statement names a completed booking", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-coreplan-1: the good plan passes and the feature inventory fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: INVENTORY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(resultsFile().runs[0].scenarios[0].verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-coreplan-1: WHEN the runner dry-runs the coreplan folder THEN it selects lean-coreplan-core alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
