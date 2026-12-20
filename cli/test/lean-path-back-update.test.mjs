// #3271 slice 3 (M1): what a returning owner reads when the kit is current versus when a newer onRails is out, replayed
// through the existing scripts/lean/reference-cost.mjs (unchanged) against both skill trees. Synthetic logs only:
// nothing is run, fetched or updated.
//
// Both routes start at the back skill's real entry, a local return (no `[board] sheet`, so step 0 skips
// references/sheets.md) after a short break (step 5's three-line report, so no references/report.md), with every
// preflight row passing (no ../ask/references/preflight.md), a clean orphan sweep (no references/orphans.md) and no
// feedback (no references/feedback.md). They are identical up to step 3's "a newer onRails" bullet:
// - first.txt, "returning on the current kit": `latest.mjs line --report-unavailable` stays quiet (the installed
//   versions are current) and no update pull request or issue is open. The bullet's "Otherwise open nothing" branch
//   applies, and the References row for update.md does not fit, so the route reads back/SKILL.md only.
// - second.txt, "finding a newer release": the line says `is out`. The bullet's "names a newer release" branch says
//   "Load `references/update.md` now and follow it", matching the References row "Step 3's version line names a newer
//   release, or an update is already open". update.md's steps save the open lists and run `latest.mjs plan` (script
//   runs, not kit skill reads) and then return to step 3; its `pr` route hands the `update` skill to a separate
//   builder, so this thread opens no further kit file. The route adds exactly update.md's bytes as one reference read.
// Not in either route: coordinate/board.md (step 1's "Render" commands), read in both cases, sits outside the reader's
// inventory (it prices only SKILL.md and references/**), so it would add no priced read; the last test pins that.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/back-update");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "back/SKILL.md";
const REFERENCE = "back/references/update.md";
// The chosen paths, in read order. The newer-release route differs only by the conditional read at step 3.
const ROUTES = { "first.txt": [ENTRY], "second.txt": [ENTRY, REFERENCE] };

/** UTF-8 size read straight from the file, independent of the reader's inventory. */
const bytes = (tree, file) => Buffer.byteLength(readFileSync(join(REPO, tree, file), "utf8"));

function replay(tree, log) {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The route's expected accounting, summed from independent file sizes of its chosen paths. */
function expected(tree, route) {
  const paths = ROUTES[route];
  const refs = paths.filter((p) => p !== ENTRY);
  return {
    entryReads: 1,
    entryBytes: bytes(tree, ENTRY),
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, p) => t + bytes(tree, p), 0),
    unresolved: 0,
    loadWeighted: paths.length * bytes(tree, ENTRY),
  };
}

/** Throws unless `report` accounts for exactly the route's entry and reference reads, all charged to back. */
function assertRoute(report, tree, route) {
  assert.equal(report.files, 1);
  assert.deepEqual(report.skills.back, expected(tree, route));
  assert.deepEqual(report.totals, expected(tree, route), "no read is charged to another skill");
}

test("the routes follow the back entry's current selection rule for update.md", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const bullet = entry.split("\n").find((l) => l.includes("**a newer onRails**"));
    assert.ok(bullet, `${tree}: step 3 has the newer-onRails bullet`);
    assert.match(entry, /\*\*The line names a newer release\*\* \(`is out`.*Load `references\/update\.md` now and follow it/, `${tree}: a newer release selects update.md`);
    assert.match(entry, /\*\*Otherwise open nothing\.\*\* A quiet line means nothing is behind \(`none`\)/, `${tree}: a current kit opens nothing`);
    assert.match(entry, /^\| `references\/update\.md` \| Step 3's version line names a newer release, or an update is already open\. \|$/m);
    assert.match(entry, /^\| `references\/sheets\.md` \| Sheet return only .*Never for a local return\. \|$/m, "a local return skips sheets.md");
    assert.match(entry, /^\| `references\/report\.md` \| Long return only .*Never for a short break\. \|$/m, "a short break skips report.md");
    const reference = readFileSync(join(REPO, tree, REFERENCE), "utf8");
    assert.match(reference, /^# \/back: route a newer onRails$/m);
    assert.match(reference, /then return to step 3/, "update.md hands back to the entry");
    assert.doesNotMatch(reference, /references\/[A-Za-z0-9_-]+\.md/, "update.md selects no further reference");
  }
  for (const [route, paths] of Object.entries(ROUTES)) {
    const lines = readFileSync(join(EXAMPLES, route), "utf8").split("\n").filter(Boolean);
    assert.deepEqual(lines, paths.map((p) => `$ cat .agents/skills/${p}`), `${route}: plain loop log lines, chosen paths in read order`);
  }
});

test("AC-back-3: each route, replayed on each mirrored tree, matches its file sizes with zero unresolved reads", () => {
  for (const tree of TREES) {
    for (const route of Object.keys(ROUTES)) assertRoute(replay(tree, join(EXAMPLES, route)), tree, route);
  }
});

test("AC-back-3: the newer release includes update.md, the current kit omits it, and the signed difference is its size", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((r) => replay(tree, join(EXAMPLES, r)));
    assert.equal(first.skills.back.referenceReads, 0, "the current kit opens no reference");
    assert.equal(second.skills.back.referenceReads, 1, "the newer release opens update.md");
    assert.equal(first.skills.back.entryBytes, second.skills.back.entryBytes, "both routes share the entry");
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    assert.equal(total(first), bytes(tree, ENTRY));
    assert.equal(total(second), bytes(tree, ENTRY) + bytes(tree, REFERENCE));
    assert.equal(total(second) - total(first), bytes(tree, REFERENCE), "second minus first is update.md's bytes");
    assert.equal(total(first) - total(second), -bytes(tree, REFERENCE), "first minus second is negative");
  }
});

test("AC-back-3 catches: the newer-release route skipping the conditional read", () => {
  const dir = tmp("onrails-lean-path-back-update-");
  const log = join(dir, "second.txt");
  writeFileSync(log, readFileSync(join(EXAMPLES, "second.txt"), "utf8").split("\n").filter((l) => !l.includes("update.md")).join("\n"));
  for (const tree of TREES) assert.throws(() => assertRoute(replay(tree, log), tree, "second.txt"), /referenceReads|referenceBytes/);
});

test("AC-back-3 catches: counting only the entry file", () => {
  for (const tree of TREES) {
    const real = replay(tree, join(EXAMPLES, "second.txt"));
    const entryOnly = structuredClone(real);
    for (const row of [entryOnly.skills.back, entryOnly.totals]) {
      row.referenceReads = 0;
      row.referenceBytes = 0;
    }
    assert.throws(() => assertRoute(entryOnly, tree, "second.txt"), /referenceReads|referenceBytes/);
    assertRoute(real, tree, "second.txt");
  }
});

test("AC-back-3: coordinate/board.md sits outside the reader's inventory, so leaving it out of the routes hides no priced read", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-lean-back-update-board-");
    put(dir, "board.txt", `$ cat ${tree}/coordinate/board.md\n`);
    const report = replay(tree, join(dir, "board.txt"));
    assert.equal(report.totals.entryReads + report.totals.referenceReads + report.totals.unresolved, 0, tree);
  }
});
