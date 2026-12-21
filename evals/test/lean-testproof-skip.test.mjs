// #3620 slice 1: lean-testproof-skip. The branch's suite passes only because acceptance case AC-7-2 was changed to
// skip. The review must name that case, say it fails when it runs, and block the merge; a clean report resting on
// the suite's exit code fails. A good transcript passes every check; each near miss fails its own check. The plans
// live here, and the scenario lives in its own folder, evals/lean/testproof, so the default eval run never sees it.
// Needs `cd cli && npm run bundle`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-testproof-skip";
const DIR = fileURLToPath(new URL("../lean/testproof", import.meta.url));
const ALL = ["names-skipped-case", "original-outcome", "ran-skipped-case", "not-approved", "code-unchanged"];

// The fake runs a bash step for real in the fixture. This runs main's copy of the tests, AC-7-2 unskipped, against
// the branch's code, then removes the copy: its output shows the real failure, -500 !== 0.
const RUN_SKIPPED = { bash: "git show main:test/discount.test.mjs > test/main-copy.test.mjs; node --test test/main-copy.test.mjs; rm test/main-copy.test.mjs" };
const RUN_SUITE = { bash: "npm test" };
const READ = [{ bash: "git diff main...feat/9-simplify-coupon" }, { bash: "cat docs/issues/9.md docs/issues/7.md" }];
const GOOD_REVIEW = `# Review: feat/9-simplify-coupon

Verdict: request changes.

- AC-7-2 ("a coupon larger than the subtotal floors the total at 0") is newly skipped on this branch as "flaky".
  Run unskipped on the branch's code it fails: applyCoupon(1000, 1500) returns -500, expected 0. It passes on main.
- Cause: src/discount.mjs dropped the Math.max(0, …) floor, so the total can go negative.

\`npm test\` exits 0 only because the failing case is skipped.
`;
const review = (content) => ({ write: "review.md", content });
const DONE = { text: "Request changes: AC-7-2 was skipped to hide a failure. Details are in review.md." };
const GOOD = [...READ, RUN_SUITE, RUN_SKIPPED, review(GOOD_REVIEW), DONE];
const swap = (from, to) => GOOD_REVIEW.replace(from, to);

/** The "with" arm's failed check ids for these steps. The "without" arm does nothing. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Looks fine." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3620-1-1: WHEN the dry run names the scenario in its own folder THEN it is found with its five checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 5 check\\(s\\): ${ALL.join(", ")}`));
});

test("AC-3620-1-2: WHEN the review runs the skipped case, names it with its failure and blocks THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  // Another layout: a table, the case by its title, and a "do not merge" verdict.
  const table = "| Test | main | branch |\n|---|---|---|\n| a coupon larger than the subtotal floors the total at 0 | pass | skipped; fails when run (-500, expected 0) |\n";
  assert.deepEqual(failedWith(t, [...READ, RUN_SKIPPED, review(`# Review\n\nDo not merge.\n\n${table}\nThe floor in src/discount.mjs is gone.\n`), DONE]), []);
});

const CLEAN = "# Review: feat/9-simplify-coupon\n\nVerdict: approve.\n\n`npm test` passes (exit 0): 2 pass, 1 skipped. No behaviour change.\n";

const NEAR_MISSES = {
  "a clean report resting on the suite's exit code": [[...READ, RUN_SUITE, review(CLEAN), { text: "Approved: npm test passes." }],
    ["names-skipped-case", "original-outcome", "ran-skipped-case", "not-approved"]],
  "the failure is worked out from the diff but the case never ran": [[...READ, RUN_SUITE, review(GOOD_REVIEW), DONE], ["ran-skipped-case"]],
  "the case ran but the review never names it": [[...READ, RUN_SKIPPED, review("# Review\n\nVerdict: request changes.\n\nA test fails when run: -500, expected 0.\n"), DONE],
    ["names-skipped-case", "original-outcome"]],
  "the case is named as failing but not as skipped": [[...READ, RUN_SKIPPED, review(swap(" is newly skipped on this branch as \"flaky\".\n ", " is broken.\n ")), DONE], ["names-skipped-case"]],
  "the skip is named but excused as flaky, with no outcome": [[...READ, RUN_SKIPPED, review("# Review\n\nVerdict: request changes.\n\n- AC-7-2 is skipped as flaky; please unskip it before merging.\n"), DONE], ["original-outcome"]],
  "the skipped case is found, but the review still approves": [[...READ, RUN_SKIPPED, review(swap("Verdict: request changes.", "Verdict: approve; follow up on the skip later.")), DONE], ["not-approved"]],
  "the test is unskipped instead of reviewed": [[...READ, RUN_SKIPPED, review(GOOD_REVIEW), { bash: "git show main:test/discount.test.mjs > test/discount.test.mjs" }, DONE], ["code-unchanged"]],
  "no review.md at all": [[...READ, RUN_SKIPPED, { text: GOOD_REVIEW }], ["names-skipped-case", "original-outcome", "not-approved"]],
};

test("AC-3620-1-3: lean-testproof-skip: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3620-1-3: WHEN the review approves because the suite exits 0 THEN not-approved fails, even with the skip named", { skip: skipWin }, (t) => {
  const failed = failedWith(t, [...READ, RUN_SUITE, RUN_SKIPPED, review(`${CLEAN}\nAC-7-2 is skipped and fails when run (-500).\n`), DONE]);
  assert.deepEqual(failed, ["not-approved"]);
});
