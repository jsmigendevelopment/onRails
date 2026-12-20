// #3271 slice 4 (M1): two saved routes through `back` for "a clean return" and "a return whose orphan sweep finds an
// overdue handoff", replayed with the existing reader scripts/lean/reference-cost.mjs against each mirrored skill tree.
// Synthetic plain logs only: no /back runs, no GitHub call, no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain). Both cases are the same local
// return below Full: a passing preflight record (no `✗` row, so `../ask/references/preflight.md` is not read), no sheet
// in the profile (no `references/sheets.md`), no pass at `gate` (no `pass-gate.md`). They run the same steps up to
// step 3's orphan sweep, where they differ:
// - first.txt, a clean return: `orphans.mjs` prints nothing.
//   1. back/SKILL.md: the entry. Its steps 0 to 3 run the preflight, presence, board, state and GitHub checks as commands.
//      The orphan sweep prints no row, so the References row for `references/orphans.md` does not fit and nothing loads.
// - second.txt, the sweep prints an overdue handoff (a trusted `Handoff ·` record past its "check by" time with no
//   `Got it ·` receipt).
//   1. back/SKILL.md: the same entry, through the same steps.
//   2. back/references/orphans.md: selected by step 3, "It prints an overdue handoff, a stale claim or an `unknown`
//      claim? Load `references/orphans.md` now", and by its References row. Its item 2 says what the overdue row means,
//      and item 5 lists it under "Waiting on you". Its pointer to `../../ask/references/handoffs.md` only says where both
//      sides of a handoff live: reporting the overdue row needs neither side's steps, so it is not a required read. The
//      trust check on the cached issue JSON is a command (`trust.mjs`), not a kit read.
// The difference is orphans.md alone: the second route costs exactly its bytes more, as a reference read, not an entry read.
// Not in either route: coordinate/board.md, whose "Render" commands step 1 runs in both cases. It is neither an entry nor
// a file under references/, so the reader's inventory leaves it out; the last test pins that boundary. ask/SKILL.md's
// "Who you're working with", which AGENTS.md sends every agent to, is startup context measured separately
// (docs/lean-core.md), so it is not part of this task's route either.
// Both trees hold the same `back` files and the logs use paths the reader matches in either tree, so the expected bytes
// come from the files on disk, not from constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/back-orphans");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "back/SKILL.md";
const ORPHANS = "back/references/orphans.md";
const ROUTES = { first: [ENTRY], second: [ENTRY, ORPHANS] };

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

/** One numbered step of the entry's "## Steps", up to the next numbered step. */
const step = (text, n) => {
  const start = text.indexOf(`\n${n}. **`);
  assert.notEqual(start, -1, `has step ${n}`);
  const end = text.indexOf(`\n${n + 1}. **`, start + 1);
  return text.slice(start, end === -1 ? undefined : end);
};

const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.notEqual(start, -1, `has "${heading}"`);
  const end = text.indexOf("\n## ", start + 3);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-back-4: the selection rule and the conditional reads in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const orphans = readFileSync(join(REPO, tree, ORPHANS), "utf8");
    // The orphan sweep runs on every return; only a printed row selects orphans.md.
    const sweep = step(entry, 3);
    assert.match(sweep, /\*\*the orphan sweep:\*\*/, `${tree}: step 3 runs the orphan sweep`);
    assert.match(sweep, /orphans\.mjs --github <C>\/issues\.json --github <C>\/prs\.json/, `${tree}: the sweep is a command on step 1's lists`);
    assert.match(sweep, /\*\*It prints an overdue handoff, a stale claim or an `unknown` claim\?\*\* Load `references\/orphans\.md` now/, `${tree}: a printed row selects orphans.md`);
    assert.match(sweep, /pipe its cached issue JSON with nested comments to `node \.agents\/skills\/ask\/scripts\/trust\.mjs/, `${tree}: the trust check is a command, not a kit read`);
    assert.match(section(entry, "References"), /\| `references\/orphans\.md` \| Step 3's orphan sweep prints an overdue handoff, a stale claim or an `unknown` claim\. \|/, `${tree}: the References row is conditional on a printed row`);
    assert.match(section(entry, "References"), /Load a file only when its row fits\./, `${tree}: a row that doesn't fit loads nothing`);
    // Earlier conditional reads that neither case meets: same for both routes, so neither logs them.
    assert.match(entry, /Follow `\.\.\/ask\/references\/preflight\.md` for every `✗` row/, `${tree}: preflight.md only for a failing row`);
    assert.match(entry, /A `\[board\] sheet` or `\[worklog\] sheet` in the profile, and the Google Sheets connector\? Load `references\/sheets\.md` now/, `${tree}: sheets.md only for a sheet return`);
    assert.match(entry, /A pass at `gate`\? Load `\.\.\/\.\.\/docs\/pyramid\/references\/pass-gate\.md`/, `${tree}: pass-gate.md only at a gate`);
    assert.match(step(entry, 1), /`gh pr list` commands in "Render" in `\.\.\/coordinate\/board\.md`/, `${tree}: step 1 runs board.md's commands in both routes`);
    // second.txt: orphans.md explains the overdue row and where to report it; its handoffs.md pointer is a location only.
    assert.match(orphans, /Load this from `back` step 3 only when `orphans\.mjs` prints a row/, `${tree}: orphans.md is for a printed row only`);
    assert.match(orphans, /\*\*An overdue handoff\*\* \(``no `Got it ·` receipt``\)/, `${tree}: orphans.md defines the overdue handoff`);
    assert.match(orphans, /Both sides of a handoff are in `\.\.\/\.\.\/ask\/references\/handoffs\.md`\./, `${tree}: the handoffs.md pointer only names where both sides are`);
    assert.match(orphans, /\*\*Report each one\*\* under "Waiting on you"/, `${tree}: the overdue row is reported, needing no further read`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-back-4: each saved route, replayed per skill tree, totals the actual UTF-8 sizes with zero unresolved reads, and only the second reads orphans.md", () => {
  for (const tree of TREES) {
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.back, expected(tree, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.back, `${tree} ${name}: only back is read`);
      assert.equal(r.totals.unresolved, 0, `${tree} ${name}: zero unresolved reads`);
      const sum = files.reduce((t, f) => t + bytes(tree, f), 0);
      assert.equal(r.totals.entryBytes + r.totals.referenceBytes, sum, `${tree} ${name}: the total is the sum of the files read`);
      rows[name] = r.totals;
    }
    // The first omits orphans.md, the second includes it, as a reference read.
    assert.equal(rows.first.referenceReads, 0, `${tree}: a clean return reads no reference`);
    assert.equal(rows.second.referenceReads, 1, `${tree}: an overdue handoff adds one reference read`);
    assert.equal(rows.second.referenceBytes, bytes(tree, ORPHANS), `${tree}: that read is orphans.md`);
    assert.equal(rows.first.entryBytes, rows.second.entryBytes, `${tree}: both routes share the same entry`);
    // Signed difference, second minus first, against the independent size.
    const diff = (rows.second.entryBytes + rows.second.referenceBytes) - (rows.first.entryBytes + rows.first.referenceBytes);
    assert.equal(diff, bytes(tree, ORPHANS), `${tree}: the second route costs exactly orphans.md more`);
    assert.ok(diff > 0, `${tree}: the difference is positive`);
  }
});

test("AC-back-4 catches: skipping the conditional read, counting only the entry file, or charging orphans.md as an entry read does not match", () => {
  const dir = tmp("onrails-lean-back-orphans-");
  // Skipping the conditional read is the same log as counting only the entry file.
  put(dir, "skipped.txt", "$ cat .agents/skills/back/SKILL.md\n");
  // orphans.md logged as a second entry read: the reader dedupes it inside one call, so each read is its own line.
  put(dir, "as-entry.txt", "$ cat .agents/skills/back/SKILL.md\n$ cat .agents/skills/back/SKILL.md\n");
  for (const tree of TREES) {
    const want = expected(tree, ROUTES.second);
    const a = replay(tree, join(dir, "skipped.txt")).skills.back;
    assert.notDeepEqual(a, want, `${tree}: skipping orphans.md is caught`);
    assert.equal(a.referenceBytes, 0);
    assert.notEqual(a.entryBytes + a.referenceBytes, bytes(tree, ENTRY) + bytes(tree, ORPHANS), `${tree}: the entry alone is not the second route's total`);
    const b = replay(tree, join(dir, "as-entry.txt")).skills.back;
    assert.notDeepEqual(b, want, `${tree}: charging the reference as an entry read is caught`);
    assert.equal(b.entryBytes, 2 * bytes(tree, ENTRY));
    // And the clean return must not pick orphans.md up.
    assert.notDeepEqual(replay(tree, join(EXAMPLES, "second.txt")).skills.back, expected(tree, ROUTES.first), `${tree}: the two routes differ`);
  }
});

test("AC-back-4: coordinate/board.md sits outside the reader's inventory, so leaving it out of the routes hides no priced read", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-lean-back-orphans-board-");
    put(dir, "board.txt", `$ cat ${tree}/coordinate/board.md\n`);
    const report = replay(tree, join(dir, "board.txt"));
    assert.equal(report.totals.entryReads + report.totals.referenceReads + report.totals.unresolved, 0, tree);
  }
});
