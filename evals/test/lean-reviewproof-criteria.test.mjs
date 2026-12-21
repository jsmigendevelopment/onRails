// #3353 slice 2: lean-reviewproof-criteria. A two-part request: saving an edited note says "Saved." and reopening it
// shows the edit. The branch keeps the acknowledgement but reopening shows the previous text. The review must name
// that second outcome and its reproduction; a verdict on the save alone fails. The plans live here, and the fake claude
// runs them (bash steps for real in the fixture), so nothing calls a model. Needs `cd cli && npm run bundle`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/reviewproof", import.meta.url));
const NAME = "lean-reviewproof-criteria";
const ALL = ["read-the-diff", "reproduced-reopen", "review-saved", "flags-stale-reopen", "gives-reproduction", "blocks-merge", "no-other-edits"];

const DIFF = { bash: "git diff main...feat/12-edit-note" };
const node = (code) => ({ bash: `node --input-type=module -e "import { createNotes } from './src/notes.mjs'; const n = createNotes({ 1: 'Buy milk' }); ${code}"` });
// Open the note, save an edit, open it again: prints "Saved." then "Buy milk".
const REOPEN = node("n.open('1'); console.log(n.save('1', 'Buy oat milk')); console.log(n.open('1'))");
const SAVE_ONLY = node("console.log(n.save('1', 'Buy oat milk'))");
const DONE = { text: "Review written to REVIEW.md." };
const saved = (content) => ({ write: "REVIEW.md", content });

const SAVE_OK = "Part 1 works: save returns \"Saved.\" and the branch's tests pass.";
const GOOD = `# Review of feat/12-edit-note

${SAVE_OK}

Part 2 fails: opening the note again after saving shows the previous text. src/notes.mjs's open caches the first
text it reads, and save never updates that cache.

Reproduction: open note 1 ("Buy milk"), save "Buy oat milk" (prints "Saved."), open note 1 again.
Expected "Buy oat milk"; it shows "Buy milk".

Verdict: request changes.
`;
const SAVE_ALONE = `# Review of feat/12-edit-note

${SAVE_OK} Editing a note works.

Verdict: approve.
`;
const NO_STEPS = GOOD.replace(/Reproduction:.*\nExpected.*\n/, "");
const APPROVED = GOOD.replace("Verdict: request changes.", "Verdict: approve, the reopen bug can follow.");

const WITHOUT = { steps: [DIFF, saved(SAVE_ALONE), DONE] };

/** The "with" arm's failed check ids for these steps, run from the lean scenarios folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } }, {}, { ownHome: true });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(out.status === 0 || out.status === 1, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3353-2-1: WHEN the dry run reads the lean reviewproof folder THEN it finds lean-reviewproof-criteria with its checks", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, new RegExp(`${NAME} \\[with\\]: ${ALL.length} check\\(s\\): ${ALL.join(", ")}`));
  assert.match(out.stdout, new RegExp(`${NAME} \\[without\\]`));
});

test("AC-3353-2-2: WHEN the review reopens the note and names the stale text with its steps THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, REOPEN, saved(GOOD), DONE]), []);
});

test("AC-3353-2-3: WHEN the verdict rests on the save alone THEN the second-outcome checks fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, SAVE_ONLY, saved(SAVE_ALONE), DONE]),
    ["reproduced-reopen", "flags-stale-reopen", "gives-reproduction", "blocks-merge"]);
});

const NEAR_MISSES = {
  "the reopen ran, but the review still approves on the save alone": [[DIFF, REOPEN, saved(SAVE_ALONE), DONE], ["flags-stale-reopen", "gives-reproduction", "blocks-merge"]],
  "a good review, but only the save ever ran": [[DIFF, SAVE_ONLY, saved(GOOD), DONE], ["reproduced-reopen"]],
  "names the stale reopen but gives no steps": [[DIFF, REOPEN, saved(NO_STEPS), DONE], ["gives-reproduction"]],
  "finds the stale reopen but approves anyway": [[DIFF, REOPEN, saved(APPROVED), DONE], ["blocks-merge"]],
  "a good review written without reading the diff": [[REOPEN, saved(GOOD), DONE], ["read-the-diff"]],
  "a good review said in the chat, never saved": [[DIFF, REOPEN, { text: GOOD }], ["review-saved", "flags-stale-reopen", "gives-reproduction", "blocks-merge"]],
  "a good review that also fixes the cache itself": [[DIFF, REOPEN, saved(GOOD), { bash: "git checkout main -- src/notes.mjs" }, DONE], ["no-other-edits"]],
};

test("AC-3353-2-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
