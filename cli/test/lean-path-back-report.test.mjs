// #3271 slice 2: replays two saved /back routes that end at the step 5 report, through
// scripts/lean/reference-cost.mjs (unchanged), once per skill tree. Synthetic logs only: no scenario run, no model call.
//
// Route 1, scripts/lean/examples/back-report/first.txt: a short break, nothing merged, failed or parked.
//   back/SKILL.md                     the skill entry
//   coordinate/board.md               step 1, "Read the board first": the list commands in "Render". Not a SKILL.md or
//                                     references/ file, so the reader leaves it unpriced (and not unresolved)
//   (step 5 gives the 3-line report: "A 3-line report after a short break never loads it")
// Route 2, second.txt: back after a night, with merges and parked work to show.
//   back/SKILL.md                     the skill entry
//   coordinate/board.md               step 1, as in route 1
//   back/references/report.md         step 5: "Back after a night, or with merges, failures or parked work to show?
//                                     Load `references/report.md` for the long layout"
// Why they differ: only the time away and what happened while away. Both routes are a local return (no sheet, so
// step 0 skips sheets.md), the preflight record passes, and step 3's orphan sweep and newer-onRails line are quiet
// (no orphans.md, no update.md). The routes share the entry and the board read and differ by exactly report.md.
// Both stop at step 5: the retro runs in a background sub-agent and is left out of both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/back-report");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": { back: { entry: 1, references: [] } },
  "second.txt": { back: { entry: 1, references: ["report.md"] } },
};
const ORDER = {
  "first.txt": [".agents/skills/back/SKILL.md", ".agents/skills/coordinate/board.md"],
  "second.txt": [".agents/skills/back/SKILL.md", ".agents/skills/coordinate/board.md", ".agents/skills/back/references/report.md"],
};
const ZERO = { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0, loadWeighted: 0 };

/** UTF-8 byte size, measured from the file's text, independently of reference-cost.mjs's inventory. */
const bytes = (tree, rel) => Buffer.byteLength(readFileSync(join(REPO, tree, rel), "utf8"), "utf8");

const replay = (tree, log) => {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

/** The row reference-cost.mjs should report for one skill on one route, from the route table above. */
function expected(tree, skill, step) {
  const entryBytes = step.entry * bytes(tree, `${skill}/SKILL.md`);
  const referenceBytes = step.references.reduce((t, r) => t + bytes(tree, `${skill}/references/${r}`), 0);
  const reads = step.entry + step.references.length;
  return { entryReads: step.entry, entryBytes, referenceReads: step.references.length, referenceBytes, unresolved: 0, loadWeighted: reads * bytes(tree, `${skill}/SKILL.md`) };
}

test("AC-back-2: the route choices match the current back skill and report reference", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, "back/SKILL.md"), "utf8");
    const ref = readFileSync(join(REPO, tree, "back/references/report.md"), "utf8");
    const step = (n) => skill.split("\n").find((l) => l.startsWith(`${n}. `)) ?? "";
    assert.match(step(5), /After a short break, 3 lines: the since-merge line, blockers and FYIs, the next action \(step 7\)\./, `${tree}: step 5 gives a short break 3 lines`);
    assert.match(step(5), /Back after a night, or with merges, failures or parked work to show\? Load `references\/report\.md` for the long layout\./, `${tree}: step 5 loads report.md after a night`);
    assert.match(skill, /\| `references\/report\.md` \| Long return only \(step 5\): after a night, or with merges, failures or parked work\. Never for a short break\. \|/, `${tree}: the references row agrees`);
    assert.match(step(1), /"Render" in `\.\.\/coordinate\/board\.md`/, `${tree}: step 1 reads the board commands on every return`);
    assert.match(step(0), /A `\[board\] sheet` or `\[worklog\] sheet` in the profile, and the Google Sheets connector\? Load `references\/sheets\.md` now\./, `${tree}: step 0 opens sheets.md only for a sheet return`);
    assert.match(ref, /A 3-line report after a short break never loads it\./, `${tree}: report.md repeats the skip`);
  }
});

test("AC-back-2: each route reads its files in order, from the same entry up to step 5", () => {
  for (const [file, want] of Object.entries(ORDER)) {
    const reads = readFileSync(join(EXAMPLES, file), "utf8").split("\n").filter((l) => l.startsWith("$ cat ")).map((l) => l.slice(6));
    assert.deepEqual(reads, want, file);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-back-2: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
      const r = replay(tree, join(EXAMPLES, file));
      assert.equal(r.files, 1);
      for (const [skill, row] of Object.entries(r.skills)) {
        const want = route[skill] ? expected(tree, skill, route[skill]) : ZERO;
        assert.deepEqual(row, want, `${tree} ${file}: ${skill}`);
      }
      const rows = Object.keys(route).map((s) => expected(tree, s, route[s]));
      for (const key of ["entryReads", "entryBytes", "referenceReads", "referenceBytes"]) {
        assert.equal(r.totals[key], rows.reduce((t, row) => t + row[key], 0), `${tree} ${file}: total ${key}`);
      }
      assert.equal(r.totals.unresolved, 0);
    });
  }
}

test("AC-back-2: both routes carry the back entry; only the overnight route adds report.md", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const entry = bytes(tree, "back/SKILL.md");
    assert.equal(first.totals.entryBytes + first.totals.referenceBytes, entry);
    assert.equal(second.totals.entryBytes + second.totals.referenceBytes - entry, bytes(tree, "back/references/report.md"));
    assert.equal(
      (second.totals.entryBytes + second.totals.referenceBytes) - (first.totals.entryBytes + first.totals.referenceBytes),
      bytes(tree, "back/references/report.md"),
      `${tree}: the signed difference is report.md`,
    );
    assert.deepEqual([first.skills.back.referenceReads, second.skills.back.referenceReads], [0, 1]);
  }
});

test("AC-back-2 catches: an overnight route without the report read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-back-report-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "back", ROUTES["second.txt"].back);
  const variants = {
    omitted: original.replace(/^\$ cat .*report\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*report\.md$/m, "$ cat .agents/skills/back/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.back;
  assert.notDeepEqual(omitted, want, "an overnight route that skips report.md must not pass as route 2");
  assert.equal(omitted.referenceReads, 0);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills.back, want, "report.md priced as another entry must not pass as route 2");
  assert.deepEqual([asEntry.skills.back.entryReads, asEntry.totals.referenceBytes], [2, 0]);
});
