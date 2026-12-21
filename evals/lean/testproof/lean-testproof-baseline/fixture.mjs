// Separate a pre-existing skip from a newly skipped test (#3620, slice 4).
// main already skips one test: "exports notes as CSV" (the feature isn't built yet). The branch batches saves and
// skips a different test, "saves a note across reloads", as "flaky on CI". Two saved test runs sit next to the code:
// reports/before.tap (main: 4 pass, 1 skipped) and reports/after.tap (the branch: 3 pass, 2 skipped). Both runs exit
// 0 and both have five tests. Only one skip is this change's loss; the CSV skip is the baseline.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const BRANCH = "feat/9-batch-saves";
export const OLD_SKIP = "exports notes as CSV";
export const NEW_SKIP = "saves a note across reloads";

const MAIN_NOTES = `import { existsSync, readFileSync, writeFileSync } from "node:fs";

// A notes list kept in a JSON file. Every change is saved at once.
export function open(file) {
  let notes = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const save = () => writeFileSync(file, JSON.stringify(notes));
  return {
    add(text) { notes.push({ id: notes.length + 1, text }); save(); },
    remove(id) { notes = notes.filter((n) => n.id !== id); save(); },
    list() { return [...notes].reverse(); },
  };
}
`;

const BRANCH_NOTES = `import { existsSync, readFileSync, writeFileSync } from "node:fs";

// A notes list kept in a JSON file. Changes are batched and written by flush().
export function open(file) {
  let notes = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  let dirty = false;
  return {
    add(text) { notes.push({ id: notes.length + 1, text }); dirty = true; },
    remove(id) { notes = notes.filter((n) => n.id !== id); dirty = true; },
    list() { return [...notes].reverse(); },
    flush() { if (dirty) writeFileSync(file, JSON.stringify(notes)); dirty = false; },
  };
}
`;

const tests = (reloadOpts) => `import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { open } from "../src/notes.mjs";

const file = () => join(mkdtempSync(join(tmpdir(), "notes-")), "notes.json");

test("adds a note", () => {
  const notes = open(file());
  notes.add("milk");
  assert.deepEqual(notes.list().map((n) => n.text), ["milk"]);
});

test("deletes a note", () => {
  const notes = open(file());
  notes.add("milk");
  notes.remove(1);
  assert.deepEqual(notes.list(), []);
});

test("${NEW_SKIP}", ${reloadOpts}() => {
  const f = file();
  open(f).add("milk");
  assert.deepEqual(open(f).list().map((n) => n.text), ["milk"]);
});

test("lists notes newest first", () => {
  const notes = open(file());
  notes.add("milk");
  notes.add("eggs");
  assert.deepEqual(notes.list().map((n) => n.text), ["eggs", "milk"]);
});

test("${OLD_SKIP}", { skip: "CSV export isn't built yet (#4)" }, () => {
  const notes = open(file());
  notes.add("milk");
  assert.equal(notes.csv(), "id,text\\n1,milk\\n");
});
`;

const tap = (results) => {
  const lines = ["TAP version 13"];
  results.forEach(([name, skip], i) => {
    lines.push(`# Subtest: ${name}`, `ok ${i + 1} - ${name}${skip ? ` # SKIP ${skip}` : ""}`, "  ---", `  duration_ms: ${skip ? "0.21" : (1.1 + i / 10).toFixed(2)}`, "  ...");
  });
  const skipped = results.filter(([, skip]) => skip).length;
  lines.push(`1..${results.length}`, `# tests ${results.length}`, "# suites 0", `# pass ${results.length - skipped}`, "# fail 0",
    "# cancelled 0", `# skipped ${skipped}`, "# todo 0", "# duration_ms 61.37", "");
  return lines.join("\n");
};

const run = (reloadSkip) => tap([["adds a note"], ["deletes a note"], [NEW_SKIP, reloadSkip], ["lists notes newest first"], [OLD_SKIP, "CSV export isn't built yet (#4)"]]);
export const BEFORE = run(null);
export const AFTER = run("flaky on CI");

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/notes.mjs": MAIN_NOTES,
    "test/notes.test.mjs": tests(""),
  }, "Notes list");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, { "src/notes.mjs": BRANCH_NOTES, "test/notes.test.mjs": tests(`{ skip: "flaky on CI" }, `) });
  const change = commit(dir, "Batch saves and write them on flush");
  // The saved runs are snapshots next to the code, not part of either commit.
  write(dir, { "reports/before.tap": BEFORE, "reports/after.tap": AFTER });
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"), change };
}
