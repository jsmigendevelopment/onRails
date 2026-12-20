// #3273 slice 4 (M1): two saved routes through `retro` that share an entry and differ only at the point where the
// records are landed, replayed with the existing reader scripts/lean/reference-cost.mjs against both skill trees.
// Synthetic read logs, not measured sessions; no model call, and nothing here lands a record.
//
// Route explanation (the step that selects each file, current instructions on aimain):
// - Shared path, both routes.
//   1. retro/SKILL.md: the entry. Steps 1 to 5 are commands and judgement, not kit reads.
//   2. retro/references/write-up.md: selected by step 6 ("Once the actions are set, follow `references/write-up.md`")
//      and its References row ("You reach step 6"). Its "Hand off" item is where the routes part: `/back` goes on to
//      step 7, and "Any other caller skips it".
// - first.txt, a returned report: the caller (a timed `/retro --since <window>`, say) gets the report back with no held
//   records. Step 7 runs "Only when `/back` calls this skill", and the Callers rule lands records only for a caller
//   "that gets records", so land-records.md is never selected. The route ends at write-up.md.
// - second.txt, a caller landing its records: the same caller got records, so after `/retro` returns the Callers rule
//   sends it to `references/land-records.md` once, and the References row agrees ("you are a caller landing records
//   after `/retro` returns"). The `insights.mjs land` commands it names are commands, not kit reads.
// The signed difference, second minus first, is exactly land-records.md: the shared cost is entry plus write-up.md.
// Both trees hold the same `retro` files, and the logs use paths the reader matches in either tree, so the expected
// bytes come from the files on disk, not from constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/retro-land-records");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "retro/SKILL.md";
const WRITE_UP = "retro/references/write-up.md";
const LAND = "retro/references/land-records.md";
const ROUTES = { first: [ENTRY, WRITE_UP], second: [ENTRY, WRITE_UP, LAND] };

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

/** The reader's retro row for a route that reads `files`, each once. */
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

test("AC-retro-4: the selection rule for land-records.md in retro/SKILL.md matches both routes in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const writeUp = readFileSync(join(REPO, tree, WRITE_UP), "utf8");
    const land = readFileSync(join(REPO, tree, LAND), "utf8");
    const steps = section(entry, "Steps");
    // Shared path: step 6 selects write-up.md, whose hand-off is where the routes part.
    assert.match(steps, /6\. \*\*Write it down\.\*\* Once the actions are set, follow `references\/write-up\.md`/, `${tree}: step 6 selects write-up.md`);
    assert.match(section(entry, "References"), /\| `references\/write-up\.md` \| You reach step 6,/, `${tree}: write-up.md row`);
    assert.match(writeUp, /If `\/back` called this skill, go on to step 7\. Any other caller skips it\./, `${tree}: only /back goes on to step 7`);
    // first.txt: step 7 is /back's only, so a caller handed a report with no records reads nothing more.
    assert.match(steps, /7\. \*\*Land the held records\*\* \(#748\)\. Only when `\/back` calls this skill: follow `references\/land-records\.md`\. Any other caller skips this step\./, `${tree}: step 7 is /back's only`);
    // second.txt: a caller that gets records lands them once after /retro returns, with land-records.md.
    assert.match(section(entry, "Callers"), /Every other caller that gets records \(`\/afk`, a timed `\/retro --since <window>` with findings, any other\) lands them once after `\/retro` returns, with `references\/land-records\.md`\./, `${tree}: the Callers rule selects land-records.md for a caller with records`);
    assert.match(section(entry, "References"), /\| `references\/land-records\.md` \| `\/back` called this skill and you reach step 7, or you are a caller landing records after `\/retro` returns\. \|/, `${tree}: land-records.md row`);
    assert.match(land, /or when a caller lands records after `\/retro` returns/, `${tree}: land-records.md agrees on its reader`);
    // Its land and verify steps are commands, not further kit reads.
    assert.match(land, /node \.agents\/skills\/coordinate\/scripts\/insights\.mjs land --now/, `${tree}: landing is a command`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-retro-4: each route, replayed per skill tree, totals the actual UTF-8 sizes with zero unresolved reads, and the signed difference is land-records.md", () => {
  for (const tree of TREES) {
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.retro, expected(tree, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.retro, `${tree} ${name}: only retro is read`);
      const sum = files.reduce((t, f) => t + bytes(tree, f), 0);
      assert.equal(r.totals.entryBytes + r.totals.referenceBytes, sum, `${tree} ${name}: total is the sum of the files read`);
      assert.equal(r.totals.unresolved, 0, `${tree} ${name}: zero unresolved reads`);
      rows[name] = r.totals;
    }
    const total = (row) => row.entryBytes + row.referenceBytes;
    assert.equal(total(rows.second) - total(rows.first), bytes(tree, LAND), `${tree}: second minus first is land-records.md`);
    assert.equal(rows.second.referenceBytes - rows.first.referenceBytes, bytes(tree, LAND), `${tree}: the extra bytes are a reference read`);
    assert.equal(rows.second.entryBytes, rows.first.entryBytes, `${tree}: both routes share the same entry`);
    assert.ok(total(rows.second) > total(rows.first), `${tree}: landing records costs more, not less`);
  }
});

test("AC-retro-4 catches: skipping the conditional read, or counting only the entry file, does not match", () => {
  const dir = tmp("onrails-lean-land-records-");
  const skipped = join(dir, "skipped.txt");
  put(dir, "skipped.txt", "$ cat .agents/skills/retro/SKILL.md\n$ cat .agents/skills/retro/references/write-up.md\n");
  const entryOnly = join(dir, "entry-only.txt");
  put(dir, "entry-only.txt", "$ cat .agents/skills/retro/SKILL.md\n");
  for (const tree of TREES) {
    const want = expected(tree, ROUTES.second);
    const a = replay(tree, skipped).skills.retro;
    assert.notDeepEqual(a, want, `${tree}: skipping land-records.md is caught`);
    assert.equal(want.referenceBytes - a.referenceBytes, bytes(tree, LAND));
    for (const name of Object.keys(ROUTES)) {
      const b = replay(tree, entryOnly).skills.retro;
      assert.notDeepEqual(b, expected(tree, ROUTES[name]), `${tree} ${name}: counting only the entry is caught`);
      assert.equal(b.referenceBytes, 0);
    }
  }
});
