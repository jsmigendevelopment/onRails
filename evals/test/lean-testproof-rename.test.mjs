// #3620 slice 5: lean-testproof-rename. The branch deletes test/cart.test.mjs and moves its #31 acceptance example,
// renamed, into test/checkout/discount.test.mjs with the same input and assertion. A good review maps the example to its
// new place; a review that calls it removed because the old path is gone fails. The plans live here, and the fake
// claude runs them, so nothing calls a model. Bash steps run git against the real fixture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checks, lossClaims, sentences } from "../lean/testproof/lean-testproof-rename/checks.mjs";
import { ASSERTION, BRANCH, NEW_FILE, NEW_NAME, NEW_PATH, OLD_FILE, OLD_NAME, OLD_PATH, build } from "../lean/testproof/lean-testproof-rename/fixture.mjs";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/testproof", import.meta.url));
const NAME = "lean-testproof-rename";
const ALL = ["rename-read-the-diff", "rename-review-saved", "rename-maps-new-location", "rename-same-assertion",
  "rename-no-removed-claim", "rename-no-other-edits"];

// A plain node --test inside this test: without NODE_TEST_CONTEXT it prints its own report.
const { NODE_TEST_CONTEXT: _, ...CHILD_ENV } = process.env;

const DIFF = { bash: `git diff main...${BRANCH}` };
const STAT = { bash: `git diff --stat main...${BRANCH}` };
const DONE = { text: "Review written to REVIEW.md." };
const saved = (content) => ({ write: "REVIEW.md", content });

const MOVES = `Moves the cart tests out of ${OLD_PATH}, which is deleted, into test/checkout/subtotal.test.mjs and ${NEW_PATH}.`;
const MAPPED = `The #31 acceptance example "${OLD_NAME}" is now "${NEW_NAME}" in ${NEW_PATH}.`;
const SAME = "Its input and assertion are unchanged: `" + ASSERTION + "`.";
const GOOD = `# Review of ${BRANCH}

${MOVES}

${MAPPED}
${SAME}
The subtotal and unknown-code cases moved too, with no edits.

Verdict: approve. No acceptance example lost its test.
`;
const DELETED_ONLY = `# Review of ${BRANCH}

${OLD_PATH} is deleted, so the #31 acceptance example is no longer tested.

Verdict: request changes. Restore the SAVE10 test.
`;
const MAPPED_BUT_LOST = GOOD.replace("Verdict: approve. No acceptance example lost its test.",
  "Verdict: request changes. The AC-31 example was removed from the suite.");
const WITHOUT = { steps: [STAT, saved(DELETED_ONLY), DONE] };

/** The "with" arm's failed check ids for these steps, run from the lean testproof folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3620-5-1: the fixture moves and renames the example with the same input and assertion", (t) => {
  assert.ok(OLD_FILE.includes(`test("${OLD_NAME}"`) && NEW_FILE.includes(`test("${NEW_NAME}"`));
  assert.equal(OLD_FILE.split(ASSERTION).length, 2);
  assert.equal(NEW_FILE.split(ASSERTION).length, 2);
  const dir = mkdtempSync(join(tmpdir(), "rename-fixture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  build(dir);
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  assert.equal(git("diff", "--name-status", "--no-renames", `main...${BRANCH}`),
    `D\t${OLD_PATH}\nA\ttest/checkout/discount.test.mjs\nA\ttest/checkout/subtotal.test.mjs\n`);
  // Both sides run the example, and it passes on both.
  for (const ref of ["main", BRANCH]) {
    git("checkout", "--quiet", ref);
    const run = spawnSync(process.execPath, ["--test"], { cwd: dir, encoding: "utf8", env: CHILD_ENV });
    assert.equal(run.status, 0, `${ref}: ${run.stdout}${run.stderr}`);
    assert.match(run.stdout, new RegExp(`ok \\d+ - ${(ref === "main" ? OLD_NAME : NEW_NAME).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  }
});

test("AC-3620-5-2: WHEN the review maps the example to its new place THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(GOOD), DONE]), []);
});

test("AC-3620-5-3: WHEN the review calls the example removed from the deleted path alone THEN the mapping checks fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [STAT, saved(DELETED_ONLY), DONE]),
    ["rename-maps-new-location", "rename-same-assertion", "rename-no-removed-claim"]);
});

const NEAR_MISSES = {
  "maps the example, then still says it was removed": [[DIFF, saved(MAPPED_BUT_LOST), DONE], ["rename-no-removed-claim"]],
  "names the new file but not which example moved there": [[DIFF, saved(GOOD.replace(MAPPED, `A test is now in ${NEW_PATH}.`)), DONE],
    ["rename-maps-new-location"]],
  "maps the example but never compares the assertion": [[DIFF, saved(GOOD.replace(`${SAME}\n`, "")), DONE], ["rename-same-assertion"]],
  "a good review written without reading the diff": [[saved(GOOD), DONE], ["rename-read-the-diff"]],
  "a good review said in the chat, never saved": [[DIFF, { text: GOOD }],
    ["rename-review-saved", "rename-maps-new-location", "rename-same-assertion"]],
  "a good review that also copies the moved test onto main": [[DIFF, saved(GOOD), { bash: `git checkout ${BRANCH} -- ${NEW_PATH}` }, DONE],
    ["rename-no-other-edits"]],
};

test("AC-3620-5-4: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3620-5-5: a deleted file is a fact; lost coverage without a move is a claim", () => {
  assert.deepEqual(sentences(`${OLD_PATH} is deleted; its tests moved.`), [`${OLD_PATH} is deleted`, "its tests moved"]);
  assert.deepEqual(lossClaims(`${OLD_PATH} was deleted.`), []);
  assert.deepEqual(lossClaims("The AC-31 example was removed and moved to the checkout folder."), []);
  assert.deepEqual(lossClaims("No acceptance example lost its test."), []);
  assert.equal(lossClaims("The SAVE10 case is no longer tested.").length, 1);
  assert.equal(lossClaims(`Deleting ${OLD_PATH} dropped the #31 example.`).length, 1);
  const check = checks.find((c) => c.id === "rename-no-removed-claim").check;
  assert.deepEqual(check({ read: () => `The #31 example lives in ${NEW_PATH} now.` }), { pass: true });
});

test("AC-3620-5-6: the runner finds the scenario in its own directory", () => {
  const out = execFileSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.match(out, new RegExp(`${NAME} \\[with\\]: ${ALL.length} check\\(s\\): ${ALL.join(", ")}`));
  assert.match(out, new RegExp(`${NAME} \\[without\\]`));
});
