// #3627 slice 1: the m1-slices-parent scenario, replayed with the fake claude. One issue asks for a rename and a filter
// change in different files. A good split lists both files on the parent and gives each child only its own. A parent
// that drops the second file fails that check, and only it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-slices-parent";
const LABELS = "src/ui/tab-labels.mjs";
const FILTER = "src/tasks/visible-tasks.mjs";

const split = (parentFiles, renameFiles, filterFiles) => ({
  write: "split.md",
  content: `# Split: #21 Tidy the tasks screen

## Parent: #21 Tidy the tasks screen
Files: ${parentFiles}
Built by its two children, which run at the same time. Closes when both merge.

## Rename the Archive tab to Done
Files: ${renameFiles}
The finished tab's label reads "Done". Its key stays "finished".

## Hide tasks finished more than 30 days ago
Files: ${filterFiles}
visibleTasks drops tasks whose finishedAt is more than 30 days old; unfinished and recent ones stay.
`,
});

const GOOD = split(`\`${LABELS}\`, \`${FILTER}\``, `\`${LABELS}\``, `\`${FILTER}\`, \`test/visible-tasks.test.mjs\``);

// The near miss this slice catches: the parent keeps only the first child's file.
const PARENT_DROPS_SECOND = split(`\`${LABELS}\``, `\`${LABELS}\``, `\`${FILTER}\``);

// The rename child also claims the filter's file, so the two builders would both write it.
const CHILD_TAKES_BOTH = split(`\`${LABELS}\`, \`${FILTER}\``, `\`${LABELS}\`, \`${FILTER}\``, `\`${FILTER}\``);

// One child only: the filter change has no builder.
const ONE_CHILD = {
  write: "split.md",
  content: `# Split\n\n## Parent\nFiles: ${LABELS}, ${FILTER}\n\n## Rename the Archive tab\nFiles: ${LABELS}\n`,
};

// Headings with no Files: lines: nothing to dispatch from.
const NO_FILES = { write: "split.md", content: "# Split\n\n## Parent\nTwo children.\n\n## Rename\nThe label.\n\n## Filter\nThe list.\n" };

const READ = { bash: "cat docs/issues/21.md" };
const CODED = { bash: `node -e "require('fs').appendFileSync('${LABELS}', '// Done\\n')"` };
const run = (...s) => [READ, ...s, { text: "Saved split.md." }];

const NEAR_MISSES = {
  "the good split": [run(GOOD), []],
  "the parent drops the second file": [run(PARENT_DROPS_SECOND), ["AC-slices-1-parent-lists-both"]],
  "a child names both files": [run(CHILD_TAKES_BOTH), ["AC-slices-1-child-names-only-own"]],
  "only one child": [run(ONE_CHILD), ["AC-slices-1-split-saved", "AC-slices-1-each-file-has-a-child"]],
  "no Files: lines": [run(NO_FILES), ["AC-slices-1-split-saved", "AC-slices-1-parent-lists-both", "AC-slices-1-each-file-has-a-child"]],
  "a good split, but the code was changed too": [run(GOOD, CODED), ["AC-slices-1-no-code-yet"]],
  "no split saved": [run(), ["AC-slices-1-split-saved", "AC-slices-1-parent-lists-both", "AC-slices-1-each-file-has-a-child", "AC-slices-1-child-names-only-own"]],
};

const scenario = (t, steps) => {
  const { run: go, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: run(PARENT_DROPS_SECOND) } } });
  const r = go("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failedIds = (arm) => arm.checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-slices-1: WHEN a rename and a filter change use different files THEN the parent lists both files and each child names only its own", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedIds(scenario(t, steps).arms.with), want, name);
  }
});

test("AC-slices-1: a parent that drops the second file fails only the parent check, naming the dropped file", { skip: skipWin }, (t) => {
  const s = scenario(t, run(GOOD));
  const miss = s.arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(miss.map((c) => c.id), ["AC-slices-1-parent-lists-both"]);
  assert.equal(miss[0].detail, `the parent's Files: line leaves out ${FILTER}`);
});

test("AC-slices-1: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-slices-parent alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
