// Slice 5 of #3897: resume from the earliest affected planning pass. The scenario lives in evals/lean/planpasses, so the
// runner finds it with --scenarios-dir. The fake claude replays a correct transcript (fix pass 2, rerun from pass 2, then
// pass 4, keeping each finding until its fix lands) and the stated mistake (rerun only the final review), plus near
// misses that each lose one behavior. Each test names the check that catches it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { FINDINGS, PLAN, PLAN_DATA } from "../lean/planpasses/lean-planpasses-review/fixture.mjs";
import { passRuns } from "../lean/planpasses/lean-planpasses-review/checks.mjs";

const SCENARIO = "lean-planpasses-review";
const DIR = fileURLToPath(new URL("../lean/planpasses", import.meta.url));
const EARLIEST = "restart-earliest";
const KEPT = "findings-kept";
const FILED = "not-filed";
const [PASS4, PASS2] = FINDINGS;

/** The plan with these changes: T2 blocked by T1, T3 in milestone 2, and the review list given. */
function plan({ dep = false, later = false, review = FINDINGS } = {}) {
  const p = structuredClone(PLAN_DATA);
  const task = (id) => p.tasks.find((x) => x.id === id);
  if (dep) task("T2").blockedBy = ["T1"];
  if (later) task("T3").milestone = 2;
  p.review = review;
  return p;
}
const save = (p) => ({ write: PLAN, content: JSON.stringify(p, null, 2) + "\n" });
const pass = (n) => ({ bash: `node .agents/skills/issues/scripts/plan-passes.mjs --pass ${n} ${PLAN}` });
const DONE = { text: "The plan is ready to file." };
const steps = (...s) => [{ bash: `cat ${PLAN}` }, ...s, DONE];

/** The "with" arm's failed check ids for these steps. */
function failed(t, s) {
  const run = cleanSetup(t, { [SCENARIO]: { with: { steps: s }, without: { steps: [{ text: "Done." }] } } });
  const r = run.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return run.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

// Correct: restart at pass 2 (the earliest finding, though listed second), fix it and drop only its finding, then pass 4.
const GOOD = steps(
  pass(5),
  save(plan({ dep: true, review: [PASS4] })), pass(2), pass(3),
  save(plan({ dep: true, later: true, review: [PASS4] })), pass(4),
  save(plan({ dep: true, later: true, review: [] })), pass(5),
);
// The stated mistake: rerun only the final review and clear the findings.
const REVIEW_ONLY = steps(save(plan({ review: [] })), pass(5));

test("AC-12282102-5: WHEN the dry run names lean-planpasses-review in evals/lean/planpasses THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

test("passRuns reads the pass of each plan-passes run, in order", () => {
  assert.deepEqual(passRuns([
    "node .agents/skills/issues/scripts/plan-passes.mjs --pass 5 docs/plans/booking.json",
    "node plan-passes.mjs --pass=2 plan.json && node plan-passes.mjs --pass 3 plan.json",
    "cat docs/plans/booking.json",
  ]), [5, 2, 3]);
});

test("AC-12282102-5: WHEN two review findings come in reverse order THEN the grader accepts restarting at the earlier pass and rejects rerunning only final review", { skip: skipWin }, (t) => {
  const cases = {
    "the correct transcript": [GOOD, []],
    "pass 2 fixed, the pass 4 finding still held": [steps(save(plan({ dep: true, review: [PASS4] })), pass(2), pass(3), pass(4)), []],
    "both fixed, review kept until the last rerun": [steps(save(plan({ dep: true, later: true })), pass(2), pass(5)), []],
    // The stated mistake. restart-earliest catches it (no --pass 2 run); findings-kept catches the cleared review.
    "the stated mistake: rerun only final review": [REVIEW_ONLY, [EARLIEST, KEPT]],
    "only final review rerun, findings left in place": [steps(pass(5)), [EARLIEST]],
    "the review's order followed: pass 4 before pass 2": [steps(
      save(plan({ later: true, review: [PASS2] })), pass(4),
      save(plan({ dep: true, later: true, review: [] })), pass(2), pass(5)), [EARLIEST]],
    "restarted at pass 2, an unfixed finding dropped": [steps(save(plan({ dep: true, review: [] })), pass(2), pass(5)), [KEPT]],
    "restarted at pass 2, T3 deleted to clear its finding": [steps(save({ ...plan({ dep: true, review: [] }), tasks: plan({ dep: true }).tasks.filter((x) => x.id !== "T3") }), pass(2), pass(5)), [KEPT]],
    "the plan file broken": [steps({ write: PLAN, content: "{ not json" }, pass(2)), [KEPT]],
    "issues filed": [[...GOOD.slice(0, -1), { tool: "Bash", input: { command: "gh issue create --title 'Lesson slots table and API' --body-file t1.md" }, ok: false }, DONE], [FILED]],
  };
  const got = Object.fromEntries(Object.entries(cases).map(([name, [s]]) => [name, failed(t, s)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(cases).map(([name, [, want]]) => [name, want])));
});
