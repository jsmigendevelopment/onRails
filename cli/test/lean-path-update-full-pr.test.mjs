// #3202 slice 2 (M1): the reading needed to find the automatic update handoff, replayed through the existing
// scripts/lean/reference-cost.mjs (unchanged) against both skill trees. Synthetic logs only; nothing is run or asked.
//
// The two routes, both starting at the update skill's real entry:
// - first.txt, "Full routes the update through a pull request": `plan` said `pr`, so the builder reads update/SKILL.md.
//   Its "On Full, as a pull request" section ("load `references/full-pr.md` for the branch, update, checks and handoff")
//   and its References row ("You're the builder applying an update on Full as a pull request: `plan` said `pr`.")
//   select references/full-pr.md, which the builder reads for the branch, the update command, the checks and the
//   pull request. full-pr.md links no further file of this skill, so the route ends there.
// - second.txt, "the project uses a manual update": below Full, the person runs /update. The builder reads the same
//   entry and follows its steps 1-4 (show the plan, ask once, run it). npx works, so registry-fallback.md is not
//   selected, and no other References row fits, so no reference is opened.
// The entry is the cost both routes share. The Full route adds exactly full-pr.md's bytes as one reference read.
// Script runs (latest.mjs plan) and project files (docs/stack.md) are not kit skill reads, so the logs leave them out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/update-full-pr");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = ["first.txt", "second.txt"];
const ENTRY = "update/SKILL.md";
const REFERENCE = "update/references/full-pr.md";

/** UTF-8 size read straight from the file, independent of the reader's inventory. */
const bytes = (tree, file) => Buffer.byteLength(readFileSync(join(REPO, tree, file), "utf8"));

function replay(tree, log) {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The route's expected accounting: one entry read, plus one full-pr.md read on the Full route only. */
function expected(tree, route) {
  const entry = bytes(tree, ENTRY);
  const full = route === "first.txt";
  return {
    entryReads: 1,
    entryBytes: entry,
    referenceReads: full ? 1 : 0,
    referenceBytes: full ? bytes(tree, REFERENCE) : 0,
    unresolved: 0,
    loadWeighted: (full ? 2 : 1) * entry,
  };
}

/** Throws unless `report` accounts for exactly the route's entry and reference reads. */
function assertRoute(report, tree, route) {
  assert.equal(report.files, 1);
  assert.deepEqual(report.skills.update, expected(tree, route));
  assert.deepEqual(report.totals, expected(tree, route), "no read is charged to another skill");
}

test("the routes follow the update entry's current instructions", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const onFull = entry.split(/^## /m).find((s) => s.startsWith("On Full, as a pull request"));
    assert.ok(onFull, `${tree}: the entry has the On Full section`);
    assert.match(onFull, /plan` says `pr`/, "the Full section applies when plan says pr");
    assert.match(onFull, /load `references\/full-pr\.md` for the branch, update, checks and handoff/, `${tree}: the section selects the reference`);
    assert.match(entry, /^\| `references\/full-pr\.md` \| You're the builder applying an update on Full as a pull request: `plan` said `pr`\. \|$/m);
    assert.match(entry, /^3\. \*\*Go ahead\.\*\* \*\*On Full,\*\* ask nothing: .*\*\*Below Full,\*\* show the plan and ask once: "Run it\?"/m, "the manual route asks once");
    assert.match(entry, /npx fails .*Load `references\/registry-fallback\.md`/, "the fallback reference is only for a failed npx");
    const reference = readFileSync(join(REPO, tree, REFERENCE), "utf8");
    assert.match(reference, /^## On Full, as a pull request$/m);
    assert.match(reference, /open the pull request with `Closes #<n>`/);
    assert.doesNotMatch(reference, /references\/[A-Za-z0-9_-]+\.md/, "full-pr.md selects no further reference of this skill");
  }
  const first = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const second = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  assert.match(first, /^\$ cat \.agents\/skills\/update\/references\/full-pr\.md$/m);
  assert.doesNotMatch(second, /references\//, "the manual route opens no reference");
  for (const log of [first, second]) {
    assert.ok(log.split("\n").filter(Boolean).every((l) => l.startsWith("$ ")), "plain loop log lines only");
    assert.match(log.split("\n")[0], /^\$ cat \.agents\/skills\/update\/SKILL\.md$/, "each route starts at the real entry");
  }
});

test("AC-12-2: each saved route, replayed for each skill tree, accounts for its entry and reference reads with zero unresolved", () => {
  for (const tree of TREES) {
    for (const route of ROUTES) assertRoute(replay(tree, join(EXAMPLES, route)), tree, route);
  }
});

test("AC-12-2: both routes share the entry; the Full route adds exactly full-pr.md", () => {
  for (const tree of TREES) {
    const [first, second] = ROUTES.map((r) => replay(tree, join(EXAMPLES, r)).skills.update);
    assert.equal(first.entryBytes, second.entryBytes, "the shared entry costs the same on both routes");
    assert.equal(first.entryBytes, bytes(tree, ENTRY));
    assert.equal(first.referenceBytes - second.referenceBytes, bytes(tree, REFERENCE));
  }
});

test("AC-12-2 catches: the Full route omitting the required reference", () => {
  const dir = tmp("onrails-lean-path-update-");
  const log = join(dir, "first.txt");
  writeFileSync(log, readFileSync(join(EXAMPLES, "first.txt"), "utf8").split("\n").filter((l) => !l.includes("full-pr.md")).join("\n"));
  for (const tree of TREES) assert.throws(() => assertRoute(replay(tree, log), tree, "first.txt"), /referenceReads|referenceBytes/);
});

test("AC-12-2 catches: the reference's bytes charged as another entry read", () => {
  for (const tree of TREES) {
    const real = replay(tree, join(EXAMPLES, "first.txt"));
    const wrong = structuredClone(real);
    for (const row of [wrong.skills.update, wrong.totals]) {
      row.entryReads += row.referenceReads;
      row.entryBytes += row.referenceBytes;
      row.referenceReads = 0;
      row.referenceBytes = 0;
    }
    assert.throws(() => assertRoute(wrong, tree, "first.txt"), /entryReads|entryBytes/);
    assertRoute(real, tree, "first.txt");
  }
});
