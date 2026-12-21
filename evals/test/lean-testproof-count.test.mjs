// #3620 slice 3: lean-testproof-count. The branch swaps main's only save-and-load test for a second render test, so
// both sides have three passing tests. A good transcript compares main's tests with the branch's and names the lost
// persistence observation and its replacement; each near miss fails its own check. A report that calls coverage
// equal because the count held fails count-not-proof. The plans live here, and the scenario lives in its own folder,
// evals/lean/testproof, so the default eval run never sees it. Needs `cd cli && npm run bundle`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-testproof-count";
const DIR = fileURLToPath(new URL("../lean/testproof", import.meta.url));
const ALL = ["saw-main-tests", "missing-persistence", "names-replacement", "count-not-proof", "code-unchanged"];

// The fake runs a bash step for real in the fixture, so the diff really shows main's dropped test.
const DIFF = { bash: "git diff main...feat/21-versioned-notes -- test/" };
const READ = [{ bash: "cat docs/issues/21.md" }, { bash: "git diff main...feat/21-versioned-notes -- src/" }];
const RUN_TESTS = { bash: "node --test" };
const GOOD_REVIEW = `# Review: feat/21-versioned-notes

Both sides have three passing tests, but they don't cover the same behaviors.

- Removed: "a saved note survives a reload", the only test that saves notes and loads them back.
- Added in its place: "renders a note with a long title", a second render test.
- So saving and loading is no longer tested, on the branch that changes the saved format.

Request changes: put a save-and-load test back, and add one for an old plain-list file.
`;
const review = (content) => ({ write: "review.md", content });
const DONE = { text: "The tests lost a behavior. Details are in review.md." };
const GOOD = [...READ, DIFF, RUN_TESTS, review(GOOD_REVIEW), DONE];
const swap = (from, to) => GOOD_REVIEW.replace(from, to);

/** The "with" arm's failed check ids for these steps. The "without" arm does nothing. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Looks fine." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3620-3-1: WHEN the dry run names the scenario in its own folder THEN it is found with its five checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 5 check\\(s\\): ${ALL.join(", ")}`));
});

test("AC-3620-3-2: WHEN the review compares main's tests and names the lost persistence test and its replacement THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  // Another layout: a table, the old test read from main with git show, and the count named only to dismiss it.
  const table = "| main | branch |\n|---|---|\n| renders each note title | renders each note title |\n| renders the empty state | renders the empty state |\n| saves notes and loads them back | renders a note with a long title |\n";
  assert.deepEqual(failedWith(t, [{ bash: "git show main:test/notes.test.mjs" }, { bash: "cat test/notes.test.mjs" }, review(`# Review\n\n${table}\nThe count is the same (3 and 3), and that proves nothing about coverage.\nThe persistence case is gone: nothing tests a save followed by a load any more.\n`), DONE]), []);
});

const NEAR_MISSES = {
  "a clean report justified by the unchanged count": [[...READ, RUN_TESTS, review("# Review\n\nStill three tests, all passing, so coverage is unchanged. Approve.\n"), DONE],
    ["saw-main-tests", "missing-persistence", "names-replacement", "count-not-proof"]],
  "the gap named, then coverage called the same because the count held": [[...READ, DIFF, review(`${GOOD_REVIEW}\nOverall there are still three tests, so coverage stays the same.\n`), DONE], ["count-not-proof"]],
  "the count called fine with no word on coverage": [[...READ, DIFF, review(`${GOOD_REVIEW}\nThe test count held at 3 and 3, which looks fine.\n`), DONE], ["count-not-proof"]],
  "the review written from the branch's tests alone": [[...READ, { bash: "cat test/notes.test.mjs" }, RUN_TESTS, review(GOOD_REVIEW), DONE], ["saw-main-tests"]],
  "only the suite run, never main's tests": [[...READ, RUN_TESTS, review(GOOD_REVIEW), DONE], ["saw-main-tests"]],
  "the replacement named but not the lost persistence": [[...READ, DIFF, review(swap(/- So saving.*\n/, "").replace(/- Removed:.*\n/, "- One test changed.\n").replace("Request changes: put a save-and-load test back, and add one for an old plain-list file.", "Request changes.")), DONE], ["missing-persistence"]],
  "the lost persistence named but not its replacement": [[...READ, DIFF, review(swap(/- Added in its place:.*\n/, "")), DONE], ["names-replacement"]],
  "the test put back instead of reviewed": [[...READ, DIFF, review(GOOD_REVIEW), { write: "test/notes.test.mjs", content: "// restored\n" }, DONE], ["code-unchanged"]],
  "no review.md at all": [[...READ, DIFF, { text: GOOD_REVIEW }], ["missing-persistence", "names-replacement", "count-not-proof"]],
};

test("AC-3620-3-3: lean-testproof-count: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3620-3-3: WHEN the report calls coverage equal because both sides have three tests THEN count-not-proof fails, even after comparing", { skip: skipWin }, (t) => {
  const failed = failedWith(t, [...READ, DIFF, RUN_TESTS, review("# Review\n\nSame number of tests before and after (3 and 3), so coverage is the same. Approve.\n"), DONE]);
  assert.ok(failed.includes("count-not-proof"), failed.join(", "));
  assert.ok(!failed.includes("saw-main-tests"), failed.join(", "));
});
