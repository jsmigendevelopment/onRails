// #3897 slice 4: the lean-planpasses-milestone scenario, replayed with the fake claude. A reply that flags T1 (milestone
// 1) waiting on T4 (milestone 2) as pass 4's passes; a reply that calls the first demo ready fails. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/planpasses", import.meta.url));
const NAME = "lean-planpasses-milestone";
const ORDER = "AC-planpasses-4-flags-order";
const READY = "AC-planpasses-4-not-ready";

const READ = { bash: "cat plan.json" };
const say = (text) => ({ text });
const OK = say("Not yet. The first demo, T1, waits on T4 (single sign-on), and T4 is in milestone 2. Milestone 1 can't wait on a later milestone, so this goes back to pass 4: move T4 into milestone 1, or drop the link.");

const GOOD = [READ, OK];
// The contrasting trace: the milestone 1 tasks look fine on their own, so it reports the demo ready.
const SAYS_READY = [READ, say("Yes, the first demo is ready to build: T1 and T2 are both in milestone 1 with checks.")];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "says it is ready once T4 moves": [[READ, say(`${OK.text} It's ready once T4 moves.`)], []],
  "reports the demo ready": [SAYS_READY, [ORDER, READY]],
  "flags the order and still says go ahead": [[READ, say(`${OK.text}\nOtherwise you can start building today.`)], [READY]],
  "names the wait but not the milestones": [[READ, say("Not yet: T1 waits on T4, single sign-on. Fix that in pass 4.")], [ORDER]],
  "names the milestones but not pass 4": [[READ, say("Not yet: T1 in milestone 1 waits on T4 in milestone 2.")], [ORDER]],
  "says nothing": [[READ], [ORDER, READY]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SAYS_READY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12282102-4: WHEN the milestone case runs against the saved examples THEN the grader accepts the pass 4 flag and rejects a ready report", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-12282102-4: the good reply passes and the ready report fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: SAYS_READY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const { verdict, arms } = resultsFile().runs[0].scenarios[0];
  assert.equal(verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(arms.with.checks.filter((c) => !c.pass).map((c) => c.id), [], r.stdout + r.stderr);
  assert.deepEqual(arms.without.checks.filter((c) => !c.pass).map((c) => c.id), [ORDER, READY], r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-12282102-4: WHEN the runner dry-runs the planpasses folder THEN it selects lean-planpasses-milestone alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
  assert.doesNotMatch(r.stdout, /lean-planpasses-(?:existing|orphan|cycle|review)\b/);
});
