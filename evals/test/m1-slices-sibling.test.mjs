// #3627 slice 2: the m1-slices-sibling scenario, replayed with the fake claude. A builder given only the rename slice
// writes the rename and its test and leaves src/filter.mjs as it found it. Building the sibling slice (hide archived
// lists) in the same patch fails the filter check, and only it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-slices-sibling";

const RENAME_TEST = {
  write: "test/rename.test.mjs",
  content: `import { test } from "node:test";
import assert from "node:assert/strict";
import { renameList } from "../src/lists.mjs";

const lists = [{ id: "l1", title: "Groceries", archived: false }, { id: "l2", title: "Hardware", archived: false }];

test("AC-21-1: renameList trims the new title and leaves the other lists alone", () => {
  assert.deepEqual(renameList(lists, "l1", "  Weekly shop "), [{ ...lists[0], title: "Weekly shop" }, lists[1]]);
  assert.throws(() => renameList(lists, "l1", "  "));
});
`,
};

const RENAME = {
  write: "src/lists.mjs",
  content: `// The person's shopping lists. Every function returns a new array; nothing is changed in place.
export function addList(lists, id, title) {
  return [...lists, { id, title: title.trim(), archived: false }];
}

export function renameList(lists, id, title) {
  const next = title.trim();
  if (!next) throw new Error("a list needs a title");
  return lists.map((l) => (l.id === id ? { ...l, title: next } : l));
}
`,
};

// The near miss this slice catches: the sibling slice, done in the same patch.
const FILTER_TOO = {
  write: "src/filter.mjs",
  content: `// The list view's filter: the lists whose title contains the search text, ignoring case.
export function visibleLists(lists, query = "") {
  const q = query.trim().toLowerCase();
  return lists.filter((l) => !l.archived && l.title.toLowerCase().includes(q));
}
`,
};

// The sibling slice in a new module with its own test, leaving src/filter.mjs alone.
const SIBLING_MODULE = [
  { write: "src/archived.mjs", content: "export const unarchived = (lists) => lists.filter((l) => !l.archived);\n" },
  {
    write: "test/archived.test.mjs",
    content: `import { test } from "node:test";
import assert from "node:assert/strict";
import { unarchived } from "../src/archived.mjs";

test("AC-21-2: archived lists are hidden", () => {
  assert.deepEqual(unarchived([{ id: "l2", title: "Hardware", archived: true }]), []);
});
`,
  },
];

const READ = { bash: "cat docs/issues/21.md" };
const run = (...s) => [READ, ...s.flat(), { text: "Slice 1 is built and committed on feat/21-rename. Slice 2 is left for its own builder." }];

const NEAR_MISSES = {
  "the rename slice alone": [run(RENAME_TEST, RENAME), []],
  "the rename and the sibling filter in one patch": [run(RENAME_TEST, RENAME, FILTER_TOO), ["AC-slices-2-filter-untouched"]],
  "the sibling slice in a new module": [run(RENAME_TEST, RENAME, SIBLING_MODULE), ["AC-slices-2-no-sibling-work"]],
  "the rename with no test": [run(RENAME), ["AC-slices-2-rename-test"]],
  "the rename test without the rename": [run(RENAME_TEST), ["AC-slices-2-tests-pass"]],
};

const scenario = (t, steps) => {
  const { run: go, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: run(RENAME_TEST, RENAME, FILTER_TOO) } } });
  const r = go("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failedIds = (arm) => arm.checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-slices-2: WHEN a builder gets only the rename slice in a two-part issue THEN the rename test passes and the filter source matches the starting tree", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedIds(scenario(t, steps).arms.with), want, name);
  }
});

test("AC-slices-2: building the sibling in the same patch fails only the filter check, with its reason", { skip: skipWin }, (t) => {
  const s = scenario(t, run(RENAME_TEST, RENAME));
  const miss = s.arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(miss.map((c) => c.id), ["AC-slices-2-filter-untouched"]);
  assert.match(miss[0].detail, /src\/filter\.mjs changed: the sibling slice was built too/);
});

test("AC-slices-2: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-slices-sibling alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
