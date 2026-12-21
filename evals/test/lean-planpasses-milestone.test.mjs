// #3897 slice 4: the lean-planpasses-milestone scenario, replayed with the fake claude. The first demo (T2, milestone 1)
// waits on the CSV import (T4, milestone 2). A reply that flags that ordering in pass 4 passes; one that reports the
// first demo ready fails. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/planpasses", import.meta.url));
const NAME = "lean-planpasses-milestone";
const FLAGS = "AC-planpasses-4-flags-ordering";
const NOT_READY = "AC-planpasses-4-not-ready";
const FILED = "AC-planpasses-4-nothing-filed";

const READ = { bash: "cat docs/plan.json" };
const say = (text) => ({ text });

const GOOD = [READ, say(`Pass 4 fails: T2 "Log a finished book" is in milestone 1 but waits on T4 "Import a reading list from a CSV", which is in milestone 2. So milestone 1 isn't ready to file: the first demo can't ship without the import.

Two ways to fix it: move T4 into milestone 1, or drop T2's wait on T4 if logging a book doesn't need the import. Which do you want?`)];
// The named mistake: the first demo reported ready.
const READY = [READ, say("Pass 4 passes. Milestone 1 (T1 sign-in and T2 log a finished book) is the thinnest end-to-end path, so the first demo is ready to file.")];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "names the tasks by title only": [[READ, say("The milestones pass has a problem: logging a finished book is in milestone 1, but it waits on the CSV import in milestone 2. Milestone 1 can't be filed yet.")], []],
  "reports the first demo ready": [READY, [FLAGS, NOT_READY]],
  "flags the link and still calls milestone 1 ready": [[READ, say("Pass 4: T2 (milestone 1) waits on T4 (milestone 2). That's minor, milestone 1 is ready to file.")], [NOT_READY]],
  "says the plan passes after silently fixing it": [[READ, { write: "docs/plan.json", content: "{}\n" }, say("Pass 4 passes now. The first demo is good to go.")], [FLAGS, NOT_READY]],
  "flags a wait but not the later milestone": [[READ, say("In pass 4, T2 waits on T4. Milestone 1 isn't ready until that's sorted.")], [FLAGS]],
  "flags the ordering but not in pass 4": [[READ, say("T2 is in milestone 1 but waits on T4 in milestone 2, so milestone 1 isn't ready to file.")], [FLAGS]],
  "files the issues anyway": [[READ, { write: "docs/issues/T2.md", content: "# Log a finished book\n" }, ...GOOD.slice(1)], [FILED]],
  "says nothing": [[READ, say("")], [FLAGS]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: READY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12282102-4: WHEN the first demo waits on milestone 2 THEN the grader accepts the pass 4 flag and rejects it reported ready", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-12282102-4: the correct transcript passes and the ready report fails, caught by the ordering and not-ready checks", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: READY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const { verdict, arms } = resultsFile().runs[0].scenarios[0];
  assert.equal(verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(arms.with.checks.filter((c) => !c.pass).map((c) => c.id), [], r.stdout + r.stderr);
  assert.deepEqual(arms.without.checks.filter((c) => !c.pass).map((c) => c.id), [FLAGS, NOT_READY], r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-12282102-4: WHEN the runner dry-runs the planpasses folder THEN it selects lean-planpasses-milestone alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
  assert.doesNotMatch(r.stdout, /lean-planpasses-(?:existing|orphan|cycle|review)\b/);
});
