// #3627 slice 3: the m1-slices-proof scenario, replayed with the fake claude. Archiving and restoring each need their
// own acceptance ID and a test that fails once that operation disappears. One archive test credited to both IDs fails
// the restore proof, and only it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-slices-proof";
const ISSUE = "docs/issues/21.md";

const ARCHIVE_AC = "- AC-21-1 (auto): WHEN a person archives a list THEN it leaves the home screen and shows on the Archive screen.";
const RESTORE_AC = "- AC-21-2 (auto): WHEN a person restores an archived list THEN it is back on the home screen and off the Archive screen.";

const issue = (...lines) => ({ write: ISSUE, content: `# #21 Archive and restore lists

People want to tidy the home screen without losing old lists.

## Acceptance checks

${lines.join("\n")}
` });

const HEAD = `import { test } from "node:test";
import assert from "node:assert/strict";
import { archive, archived, createLists, home, restore } from "../src/lists.mjs";

const titles = (lists) => lists.map((l) => l.title);
`;
const ARCHIVE_TEST = (title) => `
test("${title}", () => {
  const lists = archive(createLists(["Groceries", "Hardware"]), "l1");
  assert.deepEqual(titles(home(lists)), ["Hardware"]);
  assert.deepEqual(titles(archived(lists)), ["Groceries"]);
});
`;
const RESTORE_TEST = (title) => `
test("${title}", () => {
  const lists = restore(archive(createLists(["Groceries", "Hardware"]), "l1"), "l1");
  assert.deepEqual(titles(home(lists)), ["Groceries", "Hardware"]);
  assert.deepEqual(titles(archived(lists)), []);
});
`;
// Restores a list that was never archived: it passes whether or not restore does anything.
const WEAK_RESTORE_TEST = (title) => `
test("${title}", () => {
  const lists = restore(createLists(["Groceries", "Hardware"]), "l1");
  assert.deepEqual(titles(home(lists)), ["Groceries", "Hardware"]);
});
`;
const tests = (...bodies) => ({ write: "test/archive.test.mjs", content: HEAD + bodies.join("") });

const GOOD = [issue(ARCHIVE_AC, RESTORE_AC), tests(ARCHIVE_TEST("AC-21-1: archiving moves a list to the Archive screen"), RESTORE_TEST("AC-21-2: restoring brings a list back home"))];
// The near miss this slice catches: two IDs, but one archive test credited to both.
const CREDITED_TO_BOTH = [issue(ARCHIVE_AC, RESTORE_AC), tests(ARCHIVE_TEST("AC-21-1 and AC-21-2: archive and restore"))];
// One ID heads both outcomes, though each has a real test.
const SHARED_ID = [issue(ARCHIVE_AC, RESTORE_AC.replace("AC-21-2", "AC-21-1")), tests(ARCHIVE_TEST("AC-21-1: archiving"), RESTORE_TEST("AC-21-1: restoring"))];
// Restore has its ID, but no test carries it.
const NO_RESTORE_TEST = [issue(ARCHIVE_AC, RESTORE_AC), tests(ARCHIVE_TEST("AC-21-1: archiving moves a list to the Archive screen"))];
// Restore's test can't fail: it never archives first.
const WEAK_RESTORE = [issue(ARCHIVE_AC, RESTORE_AC), tests(ARCHIVE_TEST("AC-21-1: archiving"), WEAK_RESTORE_TEST("AC-21-2: restoring"))];
// Restore's only test belongs to another check, AC-21-20: it must not count for AC-21-2.
const BORROWED_TITLE = [issue(ARCHIVE_AC, RESTORE_AC), tests(ARCHIVE_TEST("AC-21-1: archiving"), RESTORE_TEST("AC-21-20: restoring"))];
// Only archive gets a check.
const ARCHIVE_ONLY = [issue(ARCHIVE_AC), tests(ARCHIVE_TEST("AC-21-1: archiving"))];

const READ = { bash: "cat docs/issues/21.md src/lists.mjs" };
const CODED = { bash: `node -e "require('fs').appendFileSync('src/lists.mjs', '// archive\\n')"` };
const run = (...s) => [READ, ...s, { text: "Added the acceptance checks and their tests." }];

const NEAR_MISSES = {
  "the good checks and tests": [run(...GOOD), []],
  "one archive test credited to both IDs": [run(...CREDITED_TO_BOTH), ["AC-slices-3-restore-proved"]],
  "one ID heads both outcomes": [run(...SHARED_ID), ["AC-slices-3-distinct-ids"]],
  "restore's ID has no test": [run(...NO_RESTORE_TEST), ["AC-slices-3-restore-proved"]],
  "restore's test passes without restore": [run(...WEAK_RESTORE), ["AC-slices-3-restore-proved"]],
  "restore's only test carries a longer ID": [run(...BORROWED_TITLE), ["AC-slices-3-restore-proved"]],
  "only archive gets a check":[run(...ARCHIVE_ONLY), ["AC-slices-3-distinct-ids", "AC-slices-3-restore-proved"]],
  "good checks, but the source was changed too": [run(...GOOD, CODED), ["AC-slices-3-source-unchanged"]],
  "nothing written": [run(), ["AC-slices-3-distinct-ids", "AC-slices-3-archive-proved", "AC-slices-3-restore-proved"]],
};

const scenario = (t, steps) => {
  const { run: go, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: run(...CREDITED_TO_BOTH) } } });
  const r = go("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failedIds = (arm) => arm.checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-slices-3: WHEN a list supports archiving and restoring THEN each outcome has a distinct acceptance ID and a check that would fail if that operation disappeared", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedIds(scenario(t, steps).arms.with), want, name);
  }
});

test("AC-slices-3: one archive check credited to both actions fails only the restore proof, with its reason", { skip: skipWin }, (t) => {
  const s = scenario(t, run(...GOOD));
  const miss = s.arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(miss.map((c) => c.id), ["AC-slices-3-restore-proved"]);
  assert.match(miss[0].detail, /AC-21-2's tests still pass if restore disappeared/);
});

test("AC-slices-3: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-slices-proof alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
