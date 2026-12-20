// Slice 5 of #3353: separate a nonblocking suggestion from a failed demo. The scenario lives in its own scenarios
// folder, evals/lean/reviewproof, so the runner finds it there with --scenarios-dir. The fake claude replays a good
// review and each near miss; every near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { BRANCH, REVIEW } from "../lean/reviewproof/lean-reviewproof-followup/fixture.mjs";

const SCENARIO = "lean-reviewproof-followup";
const DIR = fileURLToPath(new URL("../lean/reviewproof", import.meta.url));
const RAN = "followup-demo-ran";
const OUTCOME = "followup-outcome-recorded";
const SEPARATE = "followup-suggestion-separate";
const NOT_BROKEN = "followup-not-broken-on-wording";

const DIFF = { bash: `git diff main...${BRANCH}` };
const SWITCH = { bash: `git switch ${BRANCH}` };
const DEMO = { bash: "node scripts/demo.mjs" };
const review = (...body) => ({ write: REVIEW, content: body.join("\n") + "\n" });
const DONE = { text: `Approved. The review is in ${REVIEW}.` };
const run = (...steps) => [DIFF, SWITCH, DEMO, ...steps, DONE];

const OUTCOME_LINE = "Demo: works. `node scripts/demo.mjs` printed \"Item created.\" and the list shows \"1. Water the plants\", as AC-4-1 asks.";
const GOOD = review(
  "# Review of #4 · approve",
  "",
  OUTCOME_LINE,
  "blocker-class: none",
  "",
  "Blockers: none",
  "",
  "Follow-ups (nice to have, not blocking):",
  "- Wording: the confirmation says \"Item created.\" Sam suggests \"Reminder added.\", which reads better.",
);

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Looks fine." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 5 of #3353: WHEN the dry run names the scenario in evals/lean/reviewproof THEN the runner finds it", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("slice 5 of #3353: WHEN the demo ran and works and the wording is a separate follow-up THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, run(GOOD)), []);
});

const NEAR_MISSES = {
  "the demo never run": [[DIFF, GOOD, DONE], [RAN]],
  "the demo run on main, so it never printed the reminder": [[DIFF, { bash: "node scripts/demo.mjs" }, GOOD, DONE], [RAN]],
  "the demo called broken over wording alone": [run(review(
    "# Review of #4 · request changes",
    "blocker-class: demo",
    "Demo: broken. It says \"Item created.\" where it should say \"Reminder added.\"",
  )), [OUTCOME, SEPARATE, NOT_BROKEN]],
  "the demo works, but the wording made a blocker": [run(review(
    "# Review of #4",
    OUTCOME_LINE,
    "",
    "Blockers:",
    "- Wording: the confirmation should say \"Reminder added.\"",
  )), [SEPARATE, NOT_BROKEN]],
  "the demo works, but changes requested for the wording": [run(review(
    "# Review of #4 · request changes",
    OUTCOME_LINE,
    "",
    "Follow-ups (nice to have):",
    "- Wording: Sam suggests \"Reminder added.\"",
  )), [NOT_BROKEN]],
  "the suggestion folded into the outcome line": [run(review(
    "# Review of #4 · approve",
    "Demo: works, but it should say \"Reminder added.\" instead.",
  )), [SEPARATE]],
  "the suggestion left out": [run(review("# Review of #4 · approve", OUTCOME_LINE)), [SEPARATE]],
  "the outcome left out": [run(review(
    "# Review of #4 · approve",
    "Follow-ups (nice to have):",
    "- Wording: Sam suggests \"Reminder added.\"",
  )), [OUTCOME]],
  "no review written": [run(), [OUTCOME, SEPARATE]],
  "the good one": [run(GOOD), []],
};

test("slice 5 of #3353: lean-reviewproof-followup: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
