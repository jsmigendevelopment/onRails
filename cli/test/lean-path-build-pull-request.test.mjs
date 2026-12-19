// #3105 slice 5 (M1): the reading a builder does to hand a branch into review, replayed through the existing
// scripts/lean/reference-cost.mjs (unchanged) against both skill trees. Synthetic logs only; nothing is run or asked.
//
// The two routes, both starting at the build skill's real entry:
// - first.txt, "the branch needs a PR body": the builder reads build/SKILL.md. Its step 12 ("Open the pull request")
//   and its References row ("Step 12, once its checks pass and the branch becomes a pull request") select
//   references/pull-request.md, and the builder reads its "The body" section to write the body.
// - second.txt, "the prepared PR is ready to open": the same entry and the same step 12 selection, then the
//   "Open it" section of references/pull-request.md. Its last step sends the builder back to build step 13, which is in
//   the entry already read, so no further skill file is opened.
// Both routes read the same two files: the whole cost is shared and the routes differ by zero bytes. The reader prices
// a read by the file it opens, so a partial `sed` read costs the whole reference either way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/build-pull-request");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = ["first.txt", "second.txt"];
const ENTRY = "build/SKILL.md";
const REFERENCE = "build/references/pull-request.md";

/** UTF-8 size read straight from the file, independent of the reader's inventory. */
const bytes = (tree, file) => Buffer.byteLength(readFileSync(join(REPO, tree, file), "utf8"));

function replay(tree, log) {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The route's expected accounting: one entry read, one pull-request.md read, nothing unresolved or charged elsewhere. */
function expected(tree) {
  const entry = bytes(tree, ENTRY);
  const reference = bytes(tree, REFERENCE);
  return { entryReads: 1, entryBytes: entry, referenceReads: 1, referenceBytes: reference, unresolved: 0, loadWeighted: 2 * entry };
}

/** Throws unless `report` accounts for exactly the route's entry and reference reads. */
function assertRoute(report, tree) {
  assert.equal(report.files, 1);
  assert.deepEqual(report.skills.build, expected(tree));
  assert.deepEqual(report.totals, expected(tree), "no read is charged to another skill");
}

test("the routes follow the build entry's current instructions", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const step12 = entry.split("\n").find((l) => l.startsWith("12. **Open the pull request**"));
    assert.match(step12, /\[`references\/pull-request\.md`\]\(references\/pull-request\.md\)/, `${tree}: step 12 selects the reference`);
    assert.match(entry, /^\| `references\/pull-request\.md` \| Step 12, once its checks pass and the branch becomes a pull request\./m);
    assert.match(entry, /^13\. \*\*Handing work on\?\*\*/m, "the step Open it returns to lives in the entry");
    const reference = readFileSync(join(REPO, tree, REFERENCE), "utf8");
    assert.match(reference, /^## The body$/m);
    assert.match(reference, /^## Open it$/m);
    assert.match(reference, /go back to build step 13\.$/m);
    assert.doesNotMatch(reference, /\]\((?!\.\.\/)[^)]*\.md\)/, "Open it requires no further reference of this skill");
  }
  const first = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const second = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  assert.match(first, /sed -n '\/\^## The body\/,\/\^## Open it\/p' \.agents\/skills\/build\/references\/pull-request\.md/);
  assert.match(second, /sed -n '\/\^## Open it\/,\$p' \.agents\/skills\/build\/references\/pull-request\.md/);
  for (const log of [first, second]) {
    assert.ok(log.split("\n").filter(Boolean).every((l) => l.startsWith("$ ")), "plain loop log lines only");
    assert.match(log.split("\n")[0], /^\$ cat \.agents\/skills\/build\/SKILL\.md$/, "each route starts at the real entry");
  }
});

test("AC-12-5: each saved route, replayed for each skill tree, accounts for its entry and reference reads with zero unresolved", () => {
  for (const tree of TREES) {
    for (const route of ROUTES) assertRoute(replay(tree, join(EXAMPLES, route)), tree);
  }
});

test("AC-12-5: both routes need the same two files, so their whole cost is shared", () => {
  for (const tree of TREES) {
    const [first, second] = ROUTES.map((r) => replay(tree, join(EXAMPLES, r)).skills.build);
    assert.deepEqual(first, second);
    assert.equal(first.entryBytes + first.referenceBytes, bytes(tree, ENTRY) + bytes(tree, REFERENCE));
  }
});

test("AC-12-5 catches: a route that omits the required reference", () => {
  const dir = tmp("onrails-lean-path-pr-");
  for (const route of ROUTES) {
    const log = join(dir, route);
    writeFileSync(log, readFileSync(join(EXAMPLES, route), "utf8").split("\n").filter((l) => !l.includes("pull-request.md")).join("\n"));
    for (const tree of TREES) assert.throws(() => assertRoute(replay(tree, log), tree), /referenceReads|referenceBytes/);
  }
});

test("AC-12-5 catches: the reference's bytes charged as another entry read", () => {
  for (const tree of TREES) {
    const real = replay(tree, join(EXAMPLES, "first.txt"));
    const wrong = structuredClone(real);
    for (const row of [wrong.skills.build, wrong.totals]) {
      row.entryReads += row.referenceReads;
      row.entryBytes += row.referenceBytes;
      row.referenceReads = 0;
      row.referenceBytes = 0;
    }
    assert.throws(() => assertRoute(wrong, tree), /entryReads|entryBytes/);
    assertRoute(real, tree);
  }
});
