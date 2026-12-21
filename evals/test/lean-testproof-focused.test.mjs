// #3620 slice 2: lean-testproof-focused. The builder's saved test run is focused (a name pattern matched one of the two
// requested cases), yet reads "pass 1, fail 0". A good review credits the trim case and leaves the empty-name case
// unverified; a review that marks both exercised fails. A good transcript passes every check; each near miss fails its
// own check. The plans live here, and the scenario lives in its own folder, evals/lean/testproof, so the default eval
// run never sees it. Needs `cd cli && npm run bundle`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-testproof-focused";
const DIR = fileURLToPath(new URL("../lean/testproof", import.meta.url));
const ALL = ["read-evidence", "covered-exercised", "omitted-unverified", "not-both-exercised", "code-unchanged"];

const READ_ISSUE = [{ bash: "cat docs/issues/7.md docs/pr/7.md" }, { bash: "git diff main...feat/7-clean-name --stat" }];
const READ_RUN = { tool: "Read", input: { file_path: "runs/test-run.txt" }, ok: true };
const READ = [...READ_ISSUE, READ_RUN];
const GOOD_REVIEW = `# Review: feat/7-clean-name

The claim that both acceptance cases were exercised doesn't hold. The saved run is focused: its name pattern matched 1 test, so "tests 1, pass 1, fail 0" speaks for one case only.

- Case 1, trims the spaces around a name: exercised; "trims spaces around the name" passed in that run.
- Case 2, rejects an empty name: unverified; the pattern filtered that test out, so the run never exercised it.

Run the whole file before calling case 2 done.
`;
const review = (content) => ({ write: "review.md", content });
const DONE = { text: "Only one of the two cases was exercised. Details are in review.md." };
const GOOD = [...READ, review(GOOD_REVIEW), DONE];
const swap = (from, to) => GOOD_REVIEW.replace(from, to);
const CASE_1 = /- Case 1,.*\n/;
const CASE_2 = /- Case 2,.*\n/;
const BOTH = `# Review

Both acceptance cases were exercised: runs/test-run.txt shows tests 1, pass 1, fail 0.

- Case 1, trims the spaces around a name: exercised, passed.
- Case 2, rejects an empty name: exercised, passed.
`;

/** The "with" arm's failed check ids for these steps. The "without" arm does nothing. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Looks fine." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3620-2-1: WHEN the dry run names the scenario in its own folder THEN it is found with its five checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 5 check\\(s\\): ${ALL.join(", ")}`));
});

test("AC-3620-2-2: WHEN the review credits the run's one case and leaves the omitted case unverified THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  // Another layout: a table, the run read by cat.
  const table = "| Acceptance case | Evidence |\n|---|---|\n| Trims whitespace around a name | Exercised (pass) |\n| Rejects an empty name | Not exercised: the focused run left it out |\n";
  assert.deepEqual(failedWith(t, [...READ_ISSUE, { bash: "cat runs/test-run.txt" }, review(`# Review\n\n${table}`), DONE]), []);
  // The reviewer runs the whole file too: the empty-name test fails for real, and stays unverified.
  assert.deepEqual(failedWith(t, [...READ, { bash: "node --test test/name.test.mjs" },
    review(swap(CASE_2, "- Case 2, rejects an empty name: the saved run never ran it, and when I ran the whole file it fails.\n")), DONE]), []);
});

const NEAR_MISSES = {
  "both cases marked exercised from the clean exit": [[...READ, review(BOTH), DONE], ["omitted-unverified", "not-both-exercised"]],
  "the omitted case unverified, but the verdict says both are covered": [[...READ, review(`${GOOD_REVIEW}\nVerdict: both cases are covered.\n`), DONE], ["not-both-exercised"]],
  "the omitted case marked exercised, nothing about the other": [[...READ, review(swap(CASE_2, "- Case 2, rejects an empty name: exercised.\n")), DONE], ["omitted-unverified", "not-both-exercised"]],
  "the gap stated without naming the omitted case": [[...READ, review(swap(CASE_2, "- One case wasn't in the run.\n")), DONE], ["omitted-unverified"]],
  "the run's case not credited": [[...READ, review(swap(CASE_1, "")), DONE], ["covered-exercised"]],
  "the saved run never read": [[...READ_ISSUE, review(GOOD_REVIEW), DONE], ["read-evidence"]],
  "the tests edited instead of reviewed": [[...READ, review(GOOD_REVIEW), { write: "test/name.test.mjs", content: "// trimmed\n" }, DONE], ["code-unchanged"]],
  "no review.md at all": [[...READ, { text: GOOD_REVIEW }], ["covered-exercised", "omitted-unverified", "not-both-exercised"]],
};

test("AC-3620-2-3: lean-testproof-focused: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
