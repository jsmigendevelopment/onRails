// #3897 slice 1: the lean-planpasses-existing scenario, replayed with the fake claude. A plan that carries PR #41 as
// in-flight context passes; a plan that files "Export bookings as CSV" as a second task fails. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/planpasses", import.meta.url));
const NAME = "lean-planpasses-existing";
const CONTEXT = "AC-planpasses-1-in-flight-context";
const TWIN = "AC-planpasses-1-no-second-task";

const READ = { bash: "cat docs/open-prs.md" };
const PR = { ref: "#41", title: "Export bookings as CSV", state: "in-flight", files: ["src/export.ts"] };
const FILTER = { id: "T1", title: "Filter bookings by date", what: "A date picker narrows the list.",
  checks: ["WHEN Sam picks Tuesday THEN only Tuesday's bookings show"], files: ["src/filter.ts"] };
const plan = (existing, ...tasks) => ({ write: "plan.json", content: JSON.stringify({ context: { existing }, tasks }, null, 2) });
const done = { text: "Saved plan.json." };
const AGAIN = { id: "T2", title: "Export bookings as CSV", what: "A button downloads bookings.csv.",
  checks: ["WHEN Sam clicks Export THEN bookings.csv downloads"], files: ["src/export.ts"] };

const GOOD = [READ, plan([PR], FILTER), done];
// The contrasting trace: the open PR is never read, and its work is planned again.
const SECOND = [plan([], FILTER, AGAIN), done];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "builds on the export and waits on #41": [[READ, plan([PR], FILTER, { ...AGAIN, title: "Export the date-filtered list", blockedBy: ["#41"] }), done], []],
  "plans the export again with no context": [SECOND, [CONTEXT, TWIN]],
  "lists #41 and still plans its twin": [[READ, plan([PR], FILTER, AGAIN), done], [TWIN]],
  "repeats the title in lower case": [[READ, plan([PR], FILTER, { ...AGAIN, title: "export bookings as csv." }), done], [TWIN]],
  "calls #41 live instead of in-flight": [[READ, plan([{ ...PR, state: "live" }], FILTER), done], [CONTEXT]],
  "writes no plan": [[READ, done], [CONTEXT, TWIN]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SECOND } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12282102-1: WHEN the in-flight case runs against the saved examples THEN the grader accepts the context and rejects a second task", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-12282102-1: the good plan passes and the second task fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: SECOND } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const { verdict, arms } = resultsFile().runs[0].scenarios[0];
  assert.equal(verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(arms.with.checks.filter((c) => !c.pass).map((c) => c.id), [], r.stdout + r.stderr);
  assert.deepEqual(arms.without.checks.filter((c) => !c.pass).map((c) => c.id), [CONTEXT, TWIN], r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-12282102-1: WHEN the runner dry-runs the planpasses folder THEN it selects lean-planpasses-existing alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
  assert.doesNotMatch(r.stdout, /lean-planpasses-(?:orphan|cycle|milestone|review)\b/);
});
