// #3275 slice 1 (M1): what an agent reads when the person picks Recommended at kickoff versus Full, replayed through
// the existing scripts/lean/reference-cost.mjs (unchanged) against both skill trees. Synthetic logs only: nothing is
// run, picked or written.
//
// Both routes start at the automation skill's real entry on a project with no "Automation level" section yet and no
// Full in the profile, so step 1 reads the default and step 2 shows the four-level table and asks. Neither route
// traces a switch (no references/who-reads-it.md). They are identical up to the person's answer in step 2:
// - first.txt, "Recommended kickoff": the person picks Recommended. Step 2's "Full picked?" sentence does not apply,
//   the Full automation section's "Full picked?" bullet does not apply, and the References row for full-kickoff.md says
//   "Never on Recommended, Hands-on or Custom". Recommended keeps every wait, so references/full.md (On Full only) does
//   not fit either. The route reads automation/SKILL.md only.
// - second.txt, "Full kickoff": the person picks Full. Step 2's "Full picked? Say the one-prompt line in
//   `references/full-kickoff.md`" and the bullet "Full picked? Load `references/full-kickoff.md`" select it, matching
//   the References row "Full is picked". That read is where the routes differ, so the capture stops there: the
//   one-prompt line is said from it, and the kickoff it describes runs in the idea skill. Its picks follow full.md
//   later, per decision; that conditional read is slice 2's comparison, not part of choosing the kickoff. The route
//   adds exactly full-kickoff.md's bytes as one reference read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/automation-full-kickoff");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "automation/SKILL.md";
const REFERENCE = "automation/references/full-kickoff.md";
// The chosen paths, in read order. The Full kickoff differs only by the conditional read at step 2.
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

/** Throws unless `report` accounts for exactly the route's entry and reference reads, all charged to automation. */
function assertRoute(report, tree, route) {
  assert.equal(report.files, 1);
  assert.deepEqual(report.skills.automation, expected(tree, route));
  assert.deepEqual(report.totals, expected(tree, route), "no read is charged to another skill");
}

test("the routes follow the automation entry's current selection rule for full-kickoff.md", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    assert.match(entry, /\*\*Show the four-level table,\*\* then ask which one/, `${tree}: step 2 asks for the level`);
    assert.match(entry, /Full picked\? Say the one-prompt line in `references\/full-kickoff\.md`/, `${tree}: step 2's Full pick selects full-kickoff.md`);
    assert.match(entry, /\*\*Full picked\?\*\* Load `references\/full-kickoff\.md`/, `${tree}: the Full section loads full-kickoff.md`);
    assert.match(entry, /^\| `references\/full-kickoff\.md` \| Full is picked .*Never on Recommended, Hands-on or Custom\. \|$/m, "Recommended never loads it");
    assert.match(entry, /^\| `references\/full\.md` \| On Full, /m, "full.md is for Full only, so a Recommended kickoff skips it");
    assert.match(entry, /^Recommended and Hands-on keep every wait\.$/m);
    assert.match(entry, /^\| `references\/who-reads-it\.md` \| .*Not needed to read, pick or write the level\. \|$/m, "picking the level skips who-reads-it.md");
    const reference = readFileSync(join(REPO, tree, REFERENCE), "utf8");
    assert.match(reference, /^# Full automation: one prompt$/m);
    assert.match(reference, /Load only when Full is picked/, "full-kickoff.md restates the selection rule");
    assert.deepEqual(reference.match(/\b[a-z-]+\.md\b/g).filter((f) => f !== "grill-auto.md"), ["full.md"], "it points only at full.md (later picks) and idea's grill-auto.md");
  }
  for (const [route, paths] of Object.entries(ROUTES)) {
    const lines = readFileSync(join(EXAMPLES, route), "utf8").split("\n").filter(Boolean);
    assert.deepEqual(lines, paths.map((p) => `$ cat .agents/skills/${p}`), `${route}: plain loop log lines, chosen paths in read order`);
  }
});

test("AC-automation-1: each route, replayed on each mirrored tree, matches its file sizes with zero unresolved reads", () => {
  for (const tree of TREES) {
    for (const route of Object.keys(ROUTES)) assertRoute(replay(tree, join(EXAMPLES, route)), tree, route);
  }
});

test("AC-automation-1: the Full kickoff includes full-kickoff.md, Recommended omits it, and the signed difference is its size", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((r) => replay(tree, join(EXAMPLES, r)));
    assert.equal(first.skills.automation.referenceReads, 0, "the Recommended kickoff opens no reference");
    assert.equal(second.skills.automation.referenceReads, 1, "the Full kickoff opens full-kickoff.md");
    assert.equal(first.skills.automation.entryBytes, second.skills.automation.entryBytes, "both routes share the entry");
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    assert.equal(total(first), bytes(tree, ENTRY));
    assert.equal(total(second), bytes(tree, ENTRY) + bytes(tree, REFERENCE));
    assert.equal(total(second) - total(first), bytes(tree, REFERENCE), "second minus first is full-kickoff.md's bytes");
    assert.equal(total(first) - total(second), -bytes(tree, REFERENCE), "first minus second is negative");
  }
});

test("AC-automation-1 catches: the Full kickoff skipping the conditional read", () => {
  const dir = tmp("onrails-lean-path-automation-full-kickoff-");
  const log = join(dir, "second.txt");
  writeFileSync(log, readFileSync(join(EXAMPLES, "second.txt"), "utf8").split("\n").filter((l) => !l.includes("full-kickoff.md")).join("\n"));
  for (const tree of TREES) assert.throws(() => assertRoute(replay(tree, log), tree, "second.txt"), /referenceReads|referenceBytes/);
});

test("AC-automation-1 catches: counting only the entry file", () => {
  for (const tree of TREES) {
    const real = replay(tree, join(EXAMPLES, "second.txt"));
    const entryOnly = structuredClone(real);
    for (const row of [entryOnly.skills.automation, entryOnly.totals]) {
      row.referenceReads = 0;
      row.referenceBytes = 0;
    }
    assert.throws(() => assertRoute(entryOnly, tree, "second.txt"), /referenceReads|referenceBytes/);
    assertRoute(real, tree, "second.txt");
  }
});
