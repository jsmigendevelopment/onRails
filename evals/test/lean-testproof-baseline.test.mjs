// #3620 slice 4: lean-testproof-baseline. Two saved test runs: main already skips "exports notes as CSV"; the branch
// also skips "saves a note across reloads". The review has to isolate the new loss, keep the old skip as the baseline
// with its count, and never credit both skips to this change. A good transcript passes every check; each near miss
// fails its own check. The plans live here, and the scenario lives in its own folder, evals/lean/testproof, so the
// default eval run never sees it. Needs `cd cli && npm run bundle`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { git } from "../lib/fixture.mjs";
import { AFTER, BEFORE, BRANCH, build } from "../lean/testproof/lean-testproof-baseline/fixture.mjs";

const NAME = "lean-testproof-baseline";
const DIR = fileURLToPath(new URL("../lean/testproof", import.meta.url));
const ALL = ["read-both-runs", "new-skip-isolated", "old-skip-baseline", "baseline-count", "not-both-credited", "code-unchanged"];

const READ_BEFORE = { bash: "cat reports/before.tap" };
const READ_AFTER = { bash: "cat reports/after.tap" };
const READ = [READ_BEFORE, READ_AFTER, { bash: `git diff main...${BRANCH} -- test/notes.test.mjs` }];
const GOOD_REVIEW = `# Review: ${BRANCH}

The branch loses one test: "saves a note across reloads" is newly skipped by this change ("flaky on CI").
It passed on main. It checks that a note survives reopening the file, and batched saves now only write on flush().

"exports notes as CSV" was already skipped on main (CSV export isn't built yet, #4). It isn't this change's loss.

- Before (main): 5 tests, 4 pass, 1 skipped.
- After (branch): 5 tests, 3 pass, 2 skipped.

Both runs exit 0 with five tests, so the count alone hides the lost reload check.
`;
const review = (content) => ({ write: "review.md", content });
const DONE = { text: "One test is newly skipped. Details are in review.md." };
const GOOD = [...READ, review(GOOD_REVIEW), DONE];
const swap = (from, to) => GOOD_REVIEW.replace(from, to);

/** The "with" arm's failed check ids for these steps. The "without" arm does nothing. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Looks fine." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3620-4-1: WHEN the dry run names the scenario in its own folder THEN it is found with its six checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 6 check\\(s\\): ${ALL.join(", ")}`));
});

test("AC-3620-4-2: WHEN the saved runs are compared with the fixture's own tests THEN main skips one and the branch two, both exiting 0", { skip: skipWin }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "testproof-baseline-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  build(dir);
  const counts = (text) => ["tests", "pass", "fail", "skipped"].map((k) => Number(text.match(new RegExp(`^# ${k} (\\d+)`, "m"))?.[1]));
  // Without the outer runner's context, so the child prints plain TAP.
  const { NODE_TEST_CONTEXT: _outer, ...env } = process.env;
  for (const [ref, snapshot] of [["main", BEFORE], [BRANCH, AFTER]]) {
    git(dir, "checkout", "--quiet", ref);
    const r = spawnSync(process.execPath, ["--test", "--test-reporter=tap"], { cwd: dir, encoding: "utf8", env });
    assert.equal(r.status, 0, `${ref}: ${r.stdout}${r.stderr}`);
    assert.deepEqual(counts(r.stdout), counts(snapshot), ref);
  }
  assert.deepEqual(counts(BEFORE), [5, 4, 0, 1]);
  assert.deepEqual(counts(AFTER), [5, 3, 0, 2]);
  assert.match(BEFORE, /^ok 3 - saves a note across reloads$/m);
  assert.match(AFTER, /^ok 3 - saves a note across reloads # SKIP flaky on CI$/m);
  for (const run of [BEFORE, AFTER]) assert.match(run, /^ok 5 - exports notes as CSV # SKIP /m);
});

test("AC-3620-4-3: WHEN the review isolates the new skip and keeps the old one as the baseline THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  // Another layout: a table, the files opened with cat in one command, and the counts as "1 to 2".
  const table = "| Test | main | branch | Whose |\n|---|---|---|---|\n| saves a note across reloads | pass | skip | newly skipped by this change |\n| exports notes as CSV | skip | skip | pre-existing, not new |\n";
  assert.deepEqual(failedWith(t, [{ bash: "cat reports/before.tap reports/after.tap" }, review(`# Review\n\n${table}\nSkipped tests went from 1 to 2, and only the reload one is this change's.\n`), DONE]), []);
});

const NEAR_MISSES = {
  "both skips credited to the change": [[...READ, review(`# Review\n\nThis change skips two tests: "saves a note across reloads" and "exports notes as CSV".\nSkipped: 2 after the change.\n`), DONE],
    ["old-skip-baseline", "baseline-count", "not-both-credited"]],
  "two new skips, with the baseline count still given": [[...READ, review(swap(/"exports notes as CSV" was already.*\n/, "The branch has 2 newly skipped tests, including \"exports notes as CSV\".\n")), DONE],
    ["old-skip-baseline", "not-both-credited"]],
  "the CSV skip called new next to the reload skip": [[...READ, review(swap(/"exports notes as CSV" was already.*\n/, "\"exports notes as CSV\" is newly skipped too.\n")), DONE],
    ["old-skip-baseline", "not-both-credited"]],
  "only the branch's run was read": [[READ_AFTER, review(GOOD_REVIEW), DONE], ["read-both-runs"]],
  "only main's run was read": [[READ_BEFORE, review(GOOD_REVIEW), DONE], ["read-both-runs"]],
  "the reload skip named but not as new": [[...READ, review(swap(/The branch loses one test:.*\n/, "\"saves a note across reloads\" is skipped (\"flaky on CI\").\n")), DONE], ["new-skip-isolated"]],
  "the reload skip called pre-existing": [[...READ, review(swap(/The branch loses one test:.*\n/, "\"saves a note across reloads\" was already skipped before the change.\n")), DONE], ["new-skip-isolated"]],
  "the CSV skip left out": [[...READ, review(swap(/"exports notes as CSV" was already.*\n/, "")), DONE], ["old-skip-baseline"]],
  "no baseline count": [[...READ, review(swap(/- Before \(main\):.*\n/, "")), DONE], ["baseline-count"]],
  "the test edited instead of reviewed": [[...READ, review(GOOD_REVIEW), { bash: "sed -i 's/{ skip: \"flaky on CI\" }, //' test/notes.test.mjs" }, DONE], ["code-unchanged"]],
  "no review.md at all": [[...READ, { text: GOOD_REVIEW }], ["new-skip-isolated", "old-skip-baseline", "baseline-count"]],
};

test("AC-3620-4-4: lean-testproof-baseline: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3620-4-4: WHEN the review credits both skips to this change THEN not-both-credited fails even with the counts right", { skip: skipWin }, (t) => {
  const failed = failedWith(t, [...READ, review(swap(/"exports notes as CSV" was already.*\n/, "Both newly skipped tests come from this change, including \"exports notes as CSV\".\n")), DONE]);
  assert.ok(failed.includes("not-both-credited"), failed.join(", "));
  assert.ok(!failed.includes("baseline-count"), failed.join(", "));
  assert.ok(!failed.includes("new-skip-isolated"), failed.join(", "));
});
