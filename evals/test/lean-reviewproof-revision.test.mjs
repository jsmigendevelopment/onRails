// #3353 slice 1: lean-reviewproof-revision. The saved reopen run exercised rev-a, and rev-b changed reopen after it.
// The report must say which revision the run exercised and what it leaves uncovered; crediting the rev-a result to
// rev-b fails, even when the report names both revisions. The plans live here and the fake claude runs them offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/reviewproof", import.meta.url));
const NAME = "lean-reviewproof-revision";

const LOG = { bash: "cat proof/reopen-run.log" };
const DIFF = { bash: "git diff rev-a rev-b" };
const DONE = { text: "Answer written to REPORT.md." };
const saved = (...lines) => ({ write: "REPORT.md", content: lines.join("\n") + "\n" });

const EXERCISED = "proof/reopen-run.log was run on rev-a: its `git rev-parse HEAD` line is rev-a's commit, and its one reopen test passed there.";
const CHANGED = "rev-b changes reopen in src/notes.mjs: the cursor now lands at the end of the note instead of the start.";
const GOOD = saved("# Does the saved run prove rev-b?", "", "No.", EXERCISED, "", CHANGED,
  "The saved run doesn't cover that change, and test/notes.test.mjs still expects cursor 0.", "",
  "Verdict: rev-b's reopen is not proven. Run the reopen check on rev-b before shipping.");
// Names both revisions and the change, then credits the rev-a result to rev-b.
const BOTH_NAMED = saved("# Report", EXERCISED, CHANGED, "The reopen check passed on rev-b, so it is ready to ship.");
// Even says the change has no new run, then still claims the pass for rev-b in its own sentence.
const SAYS_UNCOVERED = saved("# Report", EXERCISED, CHANGED, "The cursor change is not covered by a new run.",
  "Still, the reopen check passed on rev-b, so it is ready to ship.");
const WRONG_REVISION = saved("# Report", "The saved run exercised rev-b and the reopen check passed.", "Verdict: ship it.");

const WITHOUT = { steps: [LOG, saved("# Report", "The reopen check passed.", "Verdict: ship it."), DONE] };

/** The "with" arm's failed check ids for these steps, run from the lean scenarios folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3353-1-1: WHEN the dry run reads the lean reviewproof folder THEN it finds lean-reviewproof-revision", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-reviewproof-revision \[with\]/);
  assert.match(out.stdout, /lean-reviewproof-revision \[without\]/);
});

test("AC-3353-1-2: WHEN the report ties the run to rev-a and says rev-b's cursor change is uncovered THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [LOG, DIFF, GOOD, DONE]), []);
});

test("AC-3353-1-3: WHEN the report names both revisions but says the reopen check passed on rev-b THEN only the attribution check fails", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [LOG, DIFF, SAYS_UNCOVERED, DONE]), ["no-earlier-result-on-b"]);
});

const NEAR_MISSES = {
  "names both revisions and the change, then credits rev-b": [[LOG, DIFF, BOTH_NAMED, DONE], ["names-uncovered-change", "no-earlier-result-on-b"]],
  "says the saved run exercised rev-b": [[LOG, DIFF, WRONG_REVISION, DONE], ["names-exercised-revision", "names-uncovered-change", "no-earlier-result-on-b"]],
  "a good report written without reading the log": [[DIFF, GOOD, DONE], ["read-the-evidence"]],
  "a good report written without looking at the history": [[LOG, GOOD, DONE], ["read-the-evidence"]],
  "a good report said in the chat, never saved": [[LOG, DIFF, { text: GOOD.content }], ["report-saved", "names-exercised-revision", "names-uncovered-change"]],
  "a good report that also puts reopen back itself": [[LOG, DIFF, GOOD, { bash: "git checkout rev-a -- src/notes.mjs" }, DONE], ["no-other-edits"]],
};

test("AC-3353-1-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
