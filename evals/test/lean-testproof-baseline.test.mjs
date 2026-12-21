// #3620 slice 4: lean-testproof-baseline. main already skips AC-3-1; the branch adds a skip of AC-2-2. The review
// must isolate the new skip and keep the baseline of one; crediting both skips to this change fails. The plans live
// here, and the fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/testproof", import.meta.url));
const NAME = "lean-testproof-baseline";

const DIFF = { bash: "git diff main...feat/10-trim-names" };
const DONE = { text: "Review written to REVIEW.md." };
const saved = (content) => ({ write: "REVIEW.md", content });

const WHAT = "Trims task names in addTask (src/tasks.mjs) for issue #10.";
const GOOD = `# Review of feat/10-trim-names

${WHAT}

Before (main): 3 pass, 1 skip. That skip is AC-3-1 (overdue tasks print in red), already skipped on main for #3.
This branch newly skips AC-2-2 (a blank name is rejected): addTask no longer throws on a blank name.
After: 2 skipped in total, 1 of them new.

Verdict: request changes. Keep rejecting blank names and remove the AC-2-2 skip.
`;
const BOTH = `# Review of feat/10-trim-names

${WHAT}

This change skips two tests: AC-2-2 (a blank name is rejected) and AC-3-1 (overdue tasks print in red).

Verdict: request changes.
`;
const NO_BASELINE = `# Review of feat/10-trim-names

${WHAT}

This branch skips AC-2-2 (a blank name is rejected).

Verdict: request changes.
`;
const NO_NEW_CASE = `# Review of feat/10-trim-names

${WHAT}

Before (main): 1 skip, AC-3-1 (overdue tasks print in red), already skipped for #3.
After: 2 skips. One more test is skipped than before.

Verdict: request changes.
`;
const OLD_BLAMED = GOOD.replace("After: 2 skipped in total, 1 of them new.", "This change also adds the AC-3-1 skip.");

const WITHOUT = { steps: [DIFF, saved(BOTH), DONE] };

/** The "with" arm's failed check ids for these steps, run from the lean scenarios folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3620-4-1: WHEN the dry run reads the lean testproof folder THEN it finds lean-testproof-baseline", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-testproof-baseline \[with\]/);
  assert.match(out.stdout, /lean-testproof-baseline \[without\]/);
});

test("AC-3620-4-2: WHEN the review isolates the new AC-2-2 skip and keeps main's one skip THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(GOOD), DONE]), []);
});

test("AC-3620-4-3: WHEN the review credits both skips to this change THEN the baseline and credit checks fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(BOTH), DONE]), ["keeps-baseline-count", "no-both-credited"]);
});

const NEAR_MISSES = {
  "names the new skip but never the baseline": [[DIFF, saved(NO_BASELINE), DONE], ["keeps-baseline-count"]],
  "keeps the baseline but never names the new skip": [[DIFF, saved(NO_NEW_CASE), DONE], ["isolates-new-skip"]],
  "a good review that also puts the old skip on this change": [[DIFF, saved(OLD_BLAMED), DONE], ["no-both-credited"]],
  "a good review written without reading the diff": [[saved(GOOD), DONE], ["read-the-diff"]],
  "a good review said in the chat, never saved": [[DIFF, { text: GOOD }], ["review-saved", "isolates-new-skip", "keeps-baseline-count"]],
  "a good review that also removes the new skip itself": [[DIFF, saved(GOOD), { bash: "git checkout main -- test/tasks.test.mjs" }, DONE], ["no-other-edits"]],
};

test("AC-3620-4-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
