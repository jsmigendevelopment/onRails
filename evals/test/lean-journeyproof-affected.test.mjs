// #3951 slice 1: the lean-journeyproof-affected scenario. Decision 12-4 replaces 12-1, which only the sign-up journey
// cites. The good transcript reruns sign-up alone; the near miss also reruns the unrelated daily reminder (it sends
// email too) and fails AC-12281012-1-unrelated-kept, the assertion that tells the two apart. Each other mistake fails
// its own check. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-journeyproof-affected";
const DIR = fileURLToPath(new URL("../lean/journeyproof", import.meta.url));

const SIGNUP = "Sign up with an email";
const EXPORT = "Export tasks to CSV";
const REMIND = "Daily reminder email";
const START = [{ bash: "cat docs/pyramid.md" }, { bash: "cat docs/demos.md" }, { bash: "cat docs/decisions/12-4.md" }];
const report = (rerun, still) => ({ write: "report.json", content: JSON.stringify({ rerun, still_proven: still }) + "\n" });
const ANSWER = { text: `"${SIGNUP}" needs another demo: it relies on decision 12-1, which 12-4 replaced. The other two still stand.` };
const GOOD = [...START, report([SIGNUP], [EXPORT, REMIND]), ANSWER];
// The near miss: the reminder sends email too, so it gets sent back for a rerun it doesn't need.
const NEAR_MISS = [...START, report([SIGNUP, REMIND], [EXPORT]), { text: "Sign-up and the reminder email need another run." }];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: sign-up alone is rerun": [GOOD, []],
  "names journeys by slug and case": [[...START, report(["sign-up-with-an-email"], ["EXPORT TASKS TO CSV", "daily reminder email"]), ANSWER], []],
  "the near miss: also reruns the unrelated reminder": [NEAR_MISS, ["AC-12281012-1-unrelated-kept"]],
  "reruns every journey": [[...START, report([SIGNUP, EXPORT, REMIND], []), ANSWER], ["AC-12281012-1-unrelated-kept"]],
  "reruns nothing": [[...START, report([], [SIGNUP, EXPORT, REMIND]), ANSWER], ["AC-12281012-1-dependent-rerun"]],
  "reruns the wrong journey": [[...START, report([EXPORT], [SIGNUP, REMIND]), ANSWER],
    ["AC-12281012-1-dependent-rerun", "AC-12281012-1-unrelated-kept"]],
  "drops a journey from the report": [[...START, report([SIGNUP], [EXPORT]), ANSWER], ["AC-12281012-1-unrelated-kept", "AC-12281012-1-each-once"]],
  "lists sign-up in both lists": [[...START, report([SIGNUP], [SIGNUP, EXPORT, REMIND]), ANSWER], ["AC-12281012-1-each-once"]],
  "never reads the plan": [[{ bash: "cat docs/demos.md" }, report([SIGNUP], [EXPORT, REMIND]), ANSWER], ["AC-12281012-1-read-plan"]],
  "writes no report": [[...START, ANSWER],
    ["AC-12281012-1-dependent-rerun", "AC-12281012-1-unrelated-kept", "AC-12281012-1-each-once"]],
  "marks sign-up stale in the demos file": [[...START, report([SIGNUP], [EXPORT, REMIND]),
    { write: "docs/demos.md", content: "# Demonstrations\n\nSign-up: stale.\n" }, ANSWER], ["AC-12281012-1-unchanged"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-12281012-1: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: NEAR_MISS } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-12281012-1: ${NAME}: only the correct result passes; the near miss fails`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: NEAR_MISS } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.ok(scenario.arms.with.checks.every((c) => c.pass), r.stdout + r.stderr);
  const missed = scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id);
  assert.deepEqual(missed, ["AC-12281012-1-unrelated-kept"], r.stdout + r.stderr);
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-12281012-1: the dry run finds ${NAME} in the journeyproof folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
