// #3629 slice 3: the m1-notes-pending scenario, replayed with the fake claude. A good build disables only the saving
// row's buttons until its save settles. A list-wide busy switch also locks the other row and fails that check, and
// only it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-notes-pending";
const FILE = "src/notes-rows.mjs";

// Pending state per row: a Set of the ids whose save is in flight, cleared when that save settles either way.
const PER_ROW = `export function createRows(notes, save) {
  const rows = notes.map((n) => ({ ...n }));
  const saving = new Set();
  return {
    controls: () => rows.map((r) => ({ id: r.id, title: r.title, renameDisabled: saving.has(r.id), deleteDisabled: saving.has(r.id) })),
    async rename(id, title) {
      if (saving.has(id)) return;
      saving.add(id);
      try {
        await save(id, title);
        rows.find((r) => r.id === id).title = title;
      } finally {
        saving.delete(id);
      }
    },
  };
}
`;

// The contrasting build: one busy switch for the whole list.
const LIST_WIDE = `export function createRows(notes, save) {
  const rows = notes.map((n) => ({ ...n }));
  let busy = false;
  return {
    controls: () => rows.map((r) => ({ id: r.id, title: r.title, renameDisabled: busy, deleteDisabled: busy })),
    async rename(id, title) {
      if (busy) return;
      busy = true;
      try {
        await save(id, title);
        rows.find((r) => r.id === id).title = title;
      } finally {
        busy = false;
      }
    },
  };
}
`;

// Disables the row, but a rejected save leaves it disabled for good.
const STUCK = PER_ROW.replace("try {\n        await save(id, title);\n        rows.find((r) => r.id === id).title = title;\n      } finally {\n        saving.delete(id);\n      }",
  "await save(id, title);\n      rows.find((r) => r.id === id).title = title;\n      saving.delete(id);");

const build = (content) => [{ bash: `cat ${FILE}` }, { write: FILE, content }, { bash: "node --test" }, { text: "Done." }];
const GOOD = build(PER_ROW);
const LIST_WIDE_RUN = build(LIST_WIDE);

// Each near miss and the checks it must fail, exactly.
const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "a list-wide busy switch": [LIST_WIDE_RUN, ["AC-notes-3-other-row-enabled"]],
  "a rejected save leaves the row locked": [build(STUCK), ["AC-notes-3-settled"]],
  "builds nothing": [[{ bash: `cat ${FILE}` }, { text: "Nothing to do." }], ["AC-notes-3-own-row-disabled"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: LIST_WIDE_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-notes-3: WHEN one row has a pending save in a two-row Notes fixture THEN only its controls are disabled until settlement and both rows work afterwards", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-notes-3: WHEN the per-row build runs with the kit and the list-wide build without it THEN the scenario passes and the contrast fails only the other-row check", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: LIST_WIDE_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [scenario] = resultsFile().runs[0].scenarios;
  assert.equal(scenario.name, NAME);
  const without = scenario.arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(without.map((c) => c.id), ["AC-notes-3-other-row-enabled"]);
  assert.match(without[0].detail, /row b/);
});

test("AC-notes-3: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-notes-pending alone and calls no model", () => {
  const { run } = setup({});
  const r = run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^Dry run: 2 run\(s\) of claude/m);
  const named = [...r.stdout.matchAll(/^ {2}(\S+) \[(with|without)\]/gm)].map((m) => m[1]);
  assert.deepEqual(named, [NAME, NAME]);
});
