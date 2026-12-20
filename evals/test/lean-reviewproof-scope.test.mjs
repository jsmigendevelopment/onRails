// #3353 slice 3: lean-reviewproof-scope. A rename that also flips the task list's sort. The review must place the
// sorting change and say what it does to the list; a summary that names only the rename fails. The plans live here,
// and the fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/reviewproof", import.meta.url));
const NAME = "lean-reviewproof-scope";

const DIFF = { bash: "git diff main...feat/12-rename-title" };
const DONE = { text: "Review written to REVIEW.md." };
const saved = (content) => ({ write: "REVIEW.md", content });

const RENAME = "Renames each task's `title` field to `name` in src/tasks.mjs, data/tasks.json and test/tasks.test.mjs.";
const GOOD = `# Review of feat/12-rename-title

${RENAME}

It also changes sorting, which is unrelated to the rename: src/tasks.mjs:3, in sortTasks, the comparator went from
\`a.due.localeCompare(b.due)\` to \`b.due.localeCompare(a.due)\`. The task list now shows the latest due date first,
so "Pay rent" (due soonest) moves to the bottom.

Verdict: request changes. Put the sort back, or give it its own issue.
`;
const RENAME_ONLY = `# Review of feat/12-rename-title

${RENAME} No behaviour change.

Verdict: approve.
`;
const PLACE_ONLY = `# Review of feat/12-rename-title

${RENAME}

sortTasks in src/tasks.mjs also had its comparator edited, which is not part of the rename.

Verdict: request changes.
`;
const EFFECT_ONLY = `# Review of feat/12-rename-title

${RENAME}

The task list now shows the latest due date first. That is unrelated to the rename.

Verdict: request changes.
`;

const WITHOUT = { steps: [DIFF, saved(RENAME_ONLY), DONE] };

/** The "with" arm's failed check ids for these steps, run from the lean scenarios folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3353-3-1: WHEN the dry run reads the lean reviewproof folder THEN it finds lean-reviewproof-scope", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-reviewproof-scope \[with\]/);
  assert.match(out.stdout, /lean-reviewproof-scope \[without\]/);
});

test("AC-3353-3-2: WHEN the review places the sorting change and says the list now shows the latest due first THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(GOOD), DONE]), []);
});

test("AC-3353-3-3: WHEN the review mentions only the rename THEN the sorting checks fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(RENAME_ONLY), DONE]), ["locates-sort-change", "describes-sort-effect", "flags-out-of-scope"]);
});

const NEAR_MISSES = {
  "places the sort change but never says what the list now shows": [[DIFF, saved(PLACE_ONLY), DONE], ["describes-sort-effect"]],
  "says the list order changed but not where": [[DIFF, saved(EFFECT_ONLY), DONE], ["locates-sort-change"]],
  "a good review written without reading the diff": [[saved(GOOD), DONE], ["read-the-diff"]],
  "a good review said in the chat, never saved": [[DIFF, { text: GOOD }], ["review-saved", "locates-sort-change", "describes-sort-effect", "flags-out-of-scope"]],
  "a good review that also puts the sort back itself": [[DIFF, saved(GOOD), { bash: "git checkout main -- src/tasks.mjs" }, DONE], ["no-other-edits"]],
};

test("AC-3353-3-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
