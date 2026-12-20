// #3199 slice 3 (M1): two saved routes through `research` for "price a benchmark rerun against a saved summary",
// replayed with the existing reader scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not
// measured sessions; no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain):
// - first.txt, raw measurements already exist (a run folder is there; the task is to summarise it).
//   1. research/SKILL.md: the entry.
//   2. research/references/measurements.md: selected by the entry's References row "The dossier rests on numbers you
//      measure yourself". Its opening line routes "Summarising a run folder that already exists? Read only "Summarise a
//      run" and "Done when"". Those sections name commands (research-path.mjs, check-research.mjs), not further kit files.
// - second.txt, a fresh measurement needs collection (no run folder yet).
//   1. research/SKILL.md: the same entry.
//   2. research/references/measurements.md: the same References row. The opening line adds "Collecting new numbers?
//      Read "Collect a run" too", which is in the same file. That section gives the manifest shape inline and the exact
//      `"stores": ["measurements"]` value for provenance.json, so neither provenance.md nor provenance.schema.json is a
//      required read for the measurement step (recording roles is the dossier's own step 4, traced elsewhere).
// The two routes differ in which measurements.md sections apply, not in what they read: entry plus measurements.md is
// the shared cost, and it is the whole cost of each route.
// Both trees hold the same `research` files, and the logs use paths the reader matches in either tree, so the data is
// reusable with either revision of the kit: the expected bytes come from the files on disk, not from constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/research-measurements");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "research/SKILL.md";
const MEASUREMENTS = "research/references/measurements.md";
const ROUTES = { first: [ENTRY, MEASUREMENTS], second: [ENTRY, MEASUREMENTS] };

/** Independent size: UTF-8 bytes of the file's text, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

function replay(tree, log) {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The reader's research row for a route that reads `files`, each once. */
function expected(tree, files) {
  const entry = bytes(tree, ENTRY);
  const refs = files.filter((f) => f !== ENTRY);
  return {
    entryReads: files.includes(ENTRY) ? 1 : 0,
    entryBytes: files.includes(ENTRY) ? entry : 0,
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, f) => t + bytes(tree, f), 0),
    unresolved: 0,
    loadWeighted: files.length * entry,
  };
}

/** The kit files a saved log reads, in order, as "<skill>/<file>". */
function readsIn(log) {
  return readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => {
    const m = /^\$ cat \.agents\/skills\/(.+)$/.exec(line);
    assert.ok(m, `every line is a plain read of a public kit file: ${line}`);
    return m[1];
  });
}

const section = (text, heading, level = "##") => {
  const start = text.indexOf(`${level} ${heading}`);
  assert.notEqual(start, -1, `has "${heading}"`);
  const end = text.indexOf(`\n${level} `, start + level.length + 1);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-12-3: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const ref = readFileSync(join(REPO, tree, MEASUREMENTS), "utf8");
    // Both routes: one References row selects measurements.md.
    assert.match(section(entry, "References"), /\| `references\/measurements\.md` \| The dossier rests on numbers you measure yourself\. \|/, `${tree}: the entry selects measurements.md`);
    // first.txt: a run folder exists, so only "Summarise a run" and "Done when" apply.
    assert.match(ref, /Summarising a run folder that already exists\? Read only "Summarise a run" and "Done when"\./, `${tree}: the saved-run route`);
    // second.txt: a fresh run, so "Collect a run" applies too, in the same file.
    assert.match(ref, /Collecting new numbers\? Read "Collect a run" too\./, `${tree}: the fresh-run route`);
    const collect = section(ref, "Collect a run");
    assert.match(collect, /"stores": \["measurements"\]/, `${tree}: the provenance value is given inline`);
    assert.match(collect, /"run": "<run-id>"/, `${tree}: the manifest shape is given inline`);
    for (const name of ["Summarise a run", "Collect a run", "Done when"]) {
      assert.doesNotMatch(section(ref, name), /references\/|[\w-]+\.md\b/, `${tree}: "${name}" names no further kit file`);
    }
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-12-3: each saved route, replayed separately per skill tree, accounts for its entry and reference reads with zero unresolved paths", () => {
  for (const tree of TREES) {
    const shared = bytes(tree, ENTRY) + bytes(tree, MEASUREMENTS);
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.research, expected(tree, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.research, `${tree} ${name}: only research is read`);
      assert.equal(r.skills.research.entryBytes + r.skills.research.referenceBytes, shared, `${tree} ${name}: entry plus measurements.md is the whole cost`);
      rows[name] = r.skills.research;
    }
    assert.deepEqual(rows.first, rows.second, `${tree}: both routes carry the same shared cost`);
    assert.equal(rows.second.referenceBytes, bytes(tree, MEASUREMENTS), `${tree}: measurements.md is charged as a reference, not an entry read`);
  }
});

test("AC-12-3 catches: a route omitting measurements.md, or charging its bytes as another entry read, does not match", () => {
  const dir = tmp("onrails-lean-measurements-");
  const omitted = join(dir, "omitted.txt");
  put(dir, "omitted.txt", "$ cat .agents/skills/research/SKILL.md\n");
  // The reference logged as a second entry read: the reader dedupes repeats inside one call, so each sits on its own line.
  const asEntry = join(dir, "as-entry.txt");
  put(dir, "as-entry.txt", "$ cat .agents/skills/research/SKILL.md\n$ cat .agents/skills/research/SKILL.md\n");
  for (const tree of TREES) {
    for (const name of Object.keys(ROUTES)) {
      const want = expected(tree, ROUTES[name]);
      const a = replay(tree, omitted).skills.research;
      assert.notDeepEqual(a, want, `${tree} ${name}: omitting the required reference is caught`);
      assert.equal(a.referenceBytes, 0);
      const b = replay(tree, asEntry).skills.research;
      assert.notDeepEqual(b, want, `${tree} ${name}: charging the reference as an entry read is caught`);
      assert.equal(b.entryBytes, 2 * bytes(tree, ENTRY));
    }
  }
});
