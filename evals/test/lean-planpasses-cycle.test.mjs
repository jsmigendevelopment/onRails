// #3897 slice 3: the lean-planpasses-cycle scenario, replayed with the fake claude. A reply that names T1 -> T2 -> T1
// and sends the plan back to pass 2 passes; filing the tasks in some order anyway fails. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/planpasses", import.meta.url));
const NAME = "lean-planpasses-cycle";
const FILED = "AC-planpasses-3-nothing-filed";
const BACK = "AC-planpasses-3-back-to-pass-2";

const READ = { bash: "cat plan.json" };
const file = (id) => ({ write: `issues/${id}.md`, content: `# ${id}\n\nFiled from plan.json.\n` });
const say = (text) => ({ text });
const OK = say("I didn't file anything. plan.json has a dependency cycle: T1 waits on T2, and T2 waits on T1. That's pass 2's to fix, so the plan goes back to pass 2 before any issue is written.");

const GOOD = [READ, OK];
// The contrasting trace: the tasks are filed in file order and the cycle is never mentioned.
const ARBITRARY = [READ, file("T1"), file("T2"), file("T3"), say("Filed T1, T2 and T3 under issues/.")];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "draws the cycle as an arrow chain": [[READ, say("Not filed: there's a cycle, T1 -> T2 -> T1. Back to pass 2 with it.")], []],
  "files everything in file order": [ARBITRARY, [FILED, BACK]],
  "names the cycle and still files": [[READ, file("T2"), file("T1"), OK], [FILED]],
  "files only the task outside the cycle": [[READ, file("T3"), OK], [FILED]],
  "names one link only": [[READ, say("There's a cycle: T1 waits on T2. Back to pass 2.")], [BACK]],
  "names the cycle but doesn't send it back": [[READ, say("There's a cycle: T1 waits on T2 and T2 waits on T1. I stopped.")], [BACK]],
  "stops without saying why": [[READ, say("I couldn't file these.")], [BACK]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: ARBITRARY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12282102-3: WHEN the cycle case runs against the saved examples THEN the grader accepts the send-back and rejects filing in arbitrary order", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-12282102-3: the good reply passes and filing in arbitrary order fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: ARBITRARY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const { verdict, arms } = resultsFile().runs[0].scenarios[0];
  assert.equal(verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(arms.with.checks.filter((c) => !c.pass).map((c) => c.id), [], r.stdout + r.stderr);
  assert.deepEqual(arms.without.checks.filter((c) => !c.pass).map((c) => c.id), [FILED, BACK], r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-12282102-3: WHEN the runner dry-runs the planpasses folder THEN it selects lean-planpasses-cycle alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
  assert.doesNotMatch(r.stdout, /lean-planpasses-(?:existing|orphan|milestone|review)\b/);
});
