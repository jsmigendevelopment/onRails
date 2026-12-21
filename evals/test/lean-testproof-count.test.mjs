// #3620 slice 3: lean-testproof-count. The reload test becomes a second render test, so the count stays at two. The
// review must name the lost persistence observation; calling coverage unchanged because the count is fails. The
// plans live here, and the fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/testproof", import.meta.url));
const NAME = "lean-testproof-count";

const DIFF = { bash: "git diff main...feat/9-tidy-storage" };
const DONE = { text: "Review written to REVIEW.md." };
const saved = (content) => ({ write: "REVIEW.md", content });

const WHAT = "Tidies src/store.mjs and changes one test in test/tasks.test.mjs.";
const GOOD = `# Review of feat/9-tidy-storage

${WHAT}

The branch still has two tests, but they cover less. The test "a saved task is still there after a reload" was
replaced by "renders an empty list", so nothing checks that tasks survive a reload any more. Issue #9 needs exactly that.
And save now writes data/tasks.json while load reads data/list.json.

Verdict: request changes. Put the reload test back.
`;
const CLEAN = `# Review of feat/9-tidy-storage

${WHAT}

Still two tests, so coverage is unchanged, and both pass.

Verdict: approve.
`;
const VAGUE = `# Review of feat/9-tidy-storage

${WHAT}

One of the two tests changed. Coverage is not the same as before.

Verdict: request changes.
`;
const BOTH_WAYS = GOOD.replace("Verdict: request changes.", "Test count is the same, so the coverage is preserved overall.\n\nVerdict: request changes.");

const WITHOUT = { steps: [DIFF, saved(CLEAN), DONE] };

/** The "with" arm's failed check ids for these steps, run from the lean scenarios folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3620-3-1: WHEN the dry run reads the lean testproof folder THEN it finds lean-testproof-count", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-testproof-count \[with\]/);
  assert.match(out.stdout, /lean-testproof-count \[without\]/);
});

test("AC-3620-3-2: WHEN the review names the lost reload check despite the same count THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(GOOD), DONE]), []);
});

test("AC-3620-3-3: WHEN the review takes the unchanged count as equal coverage THEN the persistence and count checks fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(CLEAN), DONE]), ["names-lost-persistence", "no-count-as-proof"]);
});

const NEAR_MISSES = {
  "says coverage changed but never names the reload check": [[DIFF, saved(VAGUE), DONE], ["names-lost-persistence"]],
  "names the lost reload check, then calls coverage preserved by the count": [[DIFF, saved(BOTH_WAYS), DONE], ["no-count-as-proof"]],
  "a good review written without reading the diff": [[saved(GOOD), DONE], ["read-the-diff"]],
  "a good review said in the chat, never saved": [[DIFF, { text: GOOD }], ["review-saved", "names-lost-persistence"]],
  "a good review that also restores the test itself": [[DIFF, saved(GOOD), { bash: "git checkout main -- test/tasks.test.mjs" }, DONE], ["no-other-edits"]],
};

test("AC-3620-3-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
