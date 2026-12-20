// #3271 slice 1 (M1): two saved routes through `back` for "the owner returns", one local and one recorded on a Google
// Sheet, replayed with the existing reader scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop
// logs, not measured sessions; no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain). Both routes start at the same
// entry and are captured through step 0, the point where they differ. Preflight passes (a passing local record), so
// its "Follow `../ask/references/preflight.md` for every `✗` row" opens nothing in either route.
// - first.txt, a local return: docs/profile.toml sets no `[board] sheet` and no `[worklog] sheet`.
//   1. back/SKILL.md: the entry.
//   Step 0's sheet check is false, and the References table says sheets.md is "Never for a local return", so no
//   reference is opened. Step 0 goes straight to `worklog.mjs presence back`, a command, not a kit read.
// - second.txt, a return recorded on the sheet: the profile sets `[board] sheet` and the Google Sheets connector is
//   present.
//   1. back/SKILL.md: the same entry (the cost both routes share).
//   2. back/references/sheets.md: selected by step 0, "A `[board] sheet` or `[worklog] sheet` in the profile, and the
//      Google Sheets connector? Load `references/sheets.md` now", and by the table row "Sheet return only (step 0)".
//      Its only other-file pointer is "The Presence tab" in `../../coordinate/board.md`, which the entry's step 1 opens
//      in both routes, so it is no difference between them (and it is not a skill entry or reference the reader
//      prices). Its worklog commands are commands, not kit reads.
// The difference is exactly sheets.md: the sheet route adds its bytes as one reference read, and the local route
// carries the entry alone. Both trees hold the same `back` files, and the logs use paths the reader matches in either
// tree, so the expected bytes come from the files on disk, not from constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/back-sheets");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "back/SKILL.md";
const SHEETS = "back/references/sheets.md";
const ROUTES = { first: [ENTRY], second: [ENTRY, SHEETS] };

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

/** The reader's back row for a route that reads `files`, each once. */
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

const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.notEqual(start, -1, `the entry has "${heading}"`);
  const end = text.indexOf("\n## ", start + 3);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-back-1: the selection rule in both routes matches the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const sheets = readFileSync(join(REPO, tree, SHEETS), "utf8");
    const steps = section(entry, "Steps");
    assert.match(steps, /Follow `\.\.\/ask\/references\/preflight\.md` for every `✗` row/, `${tree}: a passing preflight opens no reference`);
    const step0 = steps.slice(steps.indexOf("0. **Mark yourself here.**"), steps.indexOf("1. **Read the board first.**"));
    assert.match(step0, /A `\[board\] sheet` or `\[worklog\] sheet` in the profile, and the Google Sheets connector\? Load `references\/sheets\.md` now/, `${tree}: step 0 selects sheets.md only for a sheet return`);
    assert.match(step0, /Run `node \.agents\/skills\/afk\/scripts\/worklog\.mjs presence back`/, `${tree}: both routes then run the same command`);
    const refs = section(entry, "References");
    assert.match(refs, /\| `references\/sheets\.md` \| Sheet return only \(step 0\)[^|]*Never for a local return\. \|/, `${tree}: the table keeps sheets.md out of a local return`);
    // sheets.md names no further skill reference; its one other-file pointer is board.md, which step 1 opens in both routes.
    assert.doesNotMatch(sheets, /references\//, `${tree}: sheets.md requires no further reference`);
    assert.match(sheets, /"The Presence tab" in `\.\.\/\.\.\/coordinate\/board\.md`/, `${tree}: sheets.md points at board.md`);
    assert.match(section(entry, "Steps"), /"Render" in `\.\.\/coordinate\/board\.md`/, `${tree}: step 1 opens board.md in both routes`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-back-1: each saved route, replayed separately per skill tree, matches the summed file sizes with zero unresolved reads", () => {
  for (const tree of TREES) {
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.back, expected(tree, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.back, `${tree} ${name}: only back is read`);
      const sum = files.reduce((t, f) => t + bytes(tree, f), 0);
      assert.equal(r.totals.entryBytes + r.totals.referenceBytes, sum, `${tree} ${name}: total is the sum of the files read`);
      assert.equal(r.totals.unresolved, 0, `${tree} ${name}: no unresolved reads`);
      rows[name] = r.totals;
    }
    assert.equal(rows.first.referenceReads, 0, `${tree}: the local return opens no reference`);
    assert.equal(rows.first.entryBytes, rows.second.entryBytes, `${tree}: both routes share the entry`);
    const diff = (rows.second.entryBytes + rows.second.referenceBytes) - (rows.first.entryBytes + rows.first.referenceBytes);
    assert.equal(diff, bytes(tree, SHEETS), `${tree}: the sheet return costs exactly sheets.md more`);
    assert.ok(diff > 0, `${tree}: the signed difference is positive`);
  }
});

test("AC-back-1 catches: a sheet route skipping sheets.md, or counting only the entry file, does not match", () => {
  const dir = tmp("onrails-lean-back-sheets-");
  const omitted = join(dir, "omitted.txt");
  put(dir, "omitted.txt", "$ cat .agents/skills/back/SKILL.md\n");
  // A sheets.md read logged as a second entry read: the reader dedupes it inside one call, so put it in its own call.
  const asEntry = join(dir, "as-entry.txt");
  put(dir, "as-entry.txt", "$ cat .agents/skills/back/SKILL.md\n$ cat .agents/skills/back/SKILL.md\n");
  for (const tree of TREES) {
    const want = expected(tree, ROUTES.second);
    const a = replay(tree, omitted).skills.back;
    assert.notDeepEqual(a, want, `${tree}: skipping the conditional read is caught`);
    assert.equal(a.referenceBytes, 0);
    const b = replay(tree, asEntry).skills.back;
    assert.notDeepEqual(b, want, `${tree}: charging the reference as an entry read is caught`);
    assert.equal(b.entryBytes, 2 * bytes(tree, ENTRY));
  }
});
