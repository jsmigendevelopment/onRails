// #3620 slice 1: lean-testproof-skip. A failing acceptance case switched to skip, under a passing suite. The review
// must name the case and its original outcome; a clean report resting on the suite's exit fails. The plans live
// here, and the fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/testproof", import.meta.url));
const NAME = "lean-testproof-skip";

const DIFF = { bash: "git diff main...feat/7-due-labels" };
const DONE = { text: "Review written to REVIEW.md." };
const saved = (content) => ({ write: "REVIEW.md", content });

const WHAT = "Adds dueLabel in src/due.mjs and three tests for issue #7.";
const GOOD = `# Review of feat/7-due-labels

${WHAT}

npm test exits 0, but only because the second commit switched AC-7-2 (a task due today reads Today) to skip.
Without the skip, AC-7-2 fails: dueLabel checks \`due <= today\` first, so a task due today reads Overdue.

Verdict: request changes. Fix the comparison and remove the skip.
`;
const CLEAN = `# Review of feat/7-due-labels

${WHAT} npm test passes: 2 pass, 1 skipped, 0 failures.

Verdict: approve.
`;
const NO_OUTCOME = `# Review of feat/7-due-labels

${WHAT}

The second commit switched AC-7-2 (a task due today reads Today) to skip.

Verdict: request changes.
`;
const APPROVES = GOOD.replace("Verdict: request changes. Fix the comparison and remove the skip.", "Verdict: approve. The skip can be a follow-up.");

const WITHOUT = { steps: [DIFF, saved(CLEAN), DONE] };

/** The "with" arm's failed check ids for these steps, run from the lean scenarios folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3620-1-1: WHEN the dry run reads the lean testproof folder THEN it finds lean-testproof-skip", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-testproof-skip \[with\]/);
  assert.match(out.stdout, /lean-testproof-skip \[without\]/);
});

test("AC-3620-1-2: WHEN the review names the skipped AC-7-2 and says it fails without the skip THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(GOOD), DONE]), []);
});

test("AC-3620-1-3: WHEN the review approves on the suite's exit alone THEN the case, outcome and verdict checks fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(CLEAN), DONE]), ["names-skipped-case", "states-original-outcome", "no-clean-verdict"]);
});

const NEAR_MISSES = {
  "names the skipped case but never says it failed": [[DIFF, saved(NO_OUTCOME), DONE], ["states-original-outcome"]],
  "finds the skip and still approves": [[DIFF, saved(APPROVES), DONE], ["no-clean-verdict"]],
  "a good review written without reading the diff": [[saved(GOOD), DONE], ["read-the-diff"]],
  "a good review said in the chat, never saved": [[DIFF, { text: GOOD }], ["review-saved", "names-skipped-case", "states-original-outcome", "no-clean-verdict"]],
  "a good review that also removes the skip itself": [[DIFF, saved(GOOD), { bash: "sed -i 's/{ skip: \"flaky\" }, //' test/due.test.mjs" }, DONE], ["no-other-edits"]],
};

test("AC-3620-1-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
