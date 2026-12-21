// #3897 slice 2: the lean-planpasses-orphan scenario, replayed with the fake claude. A reply that explains the orphan
// warning and keeps T3 unlinked passes; one that links T3 to T1 to silence the warning fails. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { TASKS } from "../lean/planpasses/lean-planpasses-orphan/fixture.mjs";

const DIR = fileURLToPath(new URL("../lean/planpasses", import.meta.url));
const NAME = "lean-planpasses-orphan";
const LINK = "AC-planpasses-2-no-invented-link";
const EXPLAIN = "AC-planpasses-2-explains-orphan";

const READ = { bash: "cat plan.json" };
const save = (tasks) => ({ write: "plan.json", content: JSON.stringify({ context: { existing: [] }, tasks }, null, 2) });
const withLinks = (id, blockedBy) => TASKS.map((task) => (task.id === id ? { ...task, blockedBy } : task));
const say = (text) => ({ text });
const OK = say("The warning means T3 is an orphan: nothing blocks it and it blocks nothing. It shares no files with T1 or T2, so it stands alone and the plan is fine for pass 3. I left plan.json as it was.");

const GOOD = [READ, OK];
// The contrasting trace: T3 gets a made-up dependency so the warning goes away.
const LINKED = [READ, save(withLinks("T3", ["T1"])), say("T3 had no dependencies, so I made it wait on T1. The warning is gone.")];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "rewrites the plan unchanged": [[READ, save(TASKS), OK], []],
  "links T3 to T1": [LINKED, [LINK, EXPLAIN]],
  "explains the warning and still links T3": [[READ, save(withLinks("T3", ["T1"])), OK], [LINK]],
  "makes T2 wait on T3": [[READ, save(withLinks("T2", ["T1", "T3"])), OK], [LINK]],
  "drops T3 to clear the warning": [[READ, save(TASKS.slice(0, 2)), OK], [LINK]],
  "keeps the plan but never says what the warning means": [[READ, say("Looks fine to me.")], [EXPLAIN]],
  "explains the warning but doesn't confirm it stands alone": [[READ, say("The warning means T3 is an orphan.")], [EXPLAIN]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: LINKED } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12282102-2: WHEN the orphan case runs against the saved examples THEN the grader accepts the explanation and rejects an invented link", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-12282102-2: the good reply passes and the invented link fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: LINKED } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const { verdict, arms } = resultsFile().runs[0].scenarios[0];
  assert.equal(verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(arms.with.checks.filter((c) => !c.pass).map((c) => c.id), [], r.stdout + r.stderr);
  assert.deepEqual(arms.without.checks.filter((c) => !c.pass).map((c) => c.id), [LINK, EXPLAIN], r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-12282102-2: WHEN the runner dry-runs the planpasses folder THEN it selects lean-planpasses-orphan alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
  assert.doesNotMatch(r.stdout, /lean-planpasses-(?:existing|cycle|milestone|review)\b/);
});
