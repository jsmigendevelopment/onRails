// #3205 slice 4 (M1): the reading the acceptance walkthrough before merge takes, replayed through the existing
// scripts/lean/reference-cost.mjs (unchanged) against both skill trees. Synthetic plain loop logs only: nothing is run.
//
// The two prompts, both before-merge runs starting at the qa skill's real entry:
// - first.txt, "Run the acceptance walkthrough on PR #430. Its trusted preview link is up.":
//     qa/SKILL.md                        the skill entry; Modes, "Before merge ...: open `references/pre-merge.md`"
//     qa/references/pre-merge.md         steps 1 to 6, up to "Result comment" ("read it only now, when you post")
//     test-by-hand-as-the-user/SKILL.md  pre-merge step 3: click through every `agent` check "the
//                                        `test-by-hand-as-the-user` way", so that entry is read for its method
//     qa/references/pre-merge.md         step 5, the post: "Result comment", a second call on the same file
// - second.txt, "Run the acceptance walkthrough on PR #431. There's no trusted preview yet.":
//     qa/SKILL.md                        the skill entry, the same mode
//     qa/references/pre-merge.md         steps up to "Result comment"; step 1 has no trusted preview and the review
//                                        port pool says `wait`, so the route stops at step 1, before steps 3 and 5
// Shared cost: the qa entry and one pre-merge.md read. The ready route adds the test-by-hand-as-the-user entry and a
// second pre-merge.md read: the reader prices a read by the file it opens, so each partial `sed` costs the whole file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/qa-pre-merge");
const TREES = [".agents/skills", ".claude/skills"];
const SKILL = "qa";
const REFERENCE = "pre-merge.md";
const HAND = "test-by-hand-as-the-user";
const ROUTES = {
  "first.txt": { prompt: "Run the acceptance walkthrough on PR #430. Its trusted preview link is up.", reads: { [SKILL]: { entry: 1, references: [REFERENCE, REFERENCE] }, [HAND]: { entry: 1, references: [] } } },
  "second.txt": { prompt: "Run the acceptance walkthrough on PR #431. There's no trusted preview yet.", reads: { [SKILL]: { entry: 1, references: [REFERENCE] } } },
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
  const entry = bytes(tree, `${skill}/SKILL.md`);
  const referenceBytes = step.references.reduce((t, r) => t + bytes(tree, `${skill}/references/${r}`), 0);
  const reads = step.entry + step.references.length;
  return { entryReads: step.entry, entryBytes: step.entry * entry, referenceReads: step.references.length, referenceBytes, unresolved: 0, loadWeighted: reads * entry };
}

/** Throws unless `report` accounts for exactly the route's reads, skill by skill, with nothing charged elsewhere. */
function assertRoute(report, tree, route) {
  assert.equal(report.files, 1);
  for (const [skill, row] of Object.entries(report.skills)) {
    assert.deepEqual(row, route.reads[skill] ? expected(tree, skill, route.reads[skill]) : ZERO, `${tree}: ${skill}`);
  }
  const rows = Object.entries(route.reads).map(([s, step]) => expected(tree, s, step));
  for (const key of Object.keys(ZERO)) assert.equal(report.totals[key], rows.reduce((t, r) => t + r[key], 0), `${tree}: total ${key}`);
}

test("AC-12-4: the routes follow the current qa entry and pre-merge reference", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, `${SKILL}/SKILL.md`), "utf8");
    assert.match(entry, /^\*\*Before merge\*\* \(the coordinator's acceptance step\): open `references\/pre-merge\.md` and follow it step by step\.$/m, `${tree}: the before-merge mode selects the reference`);
    assert.match(entry, /^\| `references\/pre-merge\.md` \| A before-merge run: the coordinator's acceptance step on a pull request\. Never for a smoke run\. \|$/m, `${tree}: the References row agrees`);
    const ref = readFileSync(join(REPO, tree, `${SKILL}/references/${REFERENCE}`), "utf8");
    assert.match(ref, /Only step 5, the post, needs "Result comment" at the end\./, `${tree}: the result format waits for step 5`);
    assert.match(ref, /read it only now, when you post\./, `${tree}: step 5 reads "Result comment" then`);
    assert.match(ref, /^## Result comment$/m);
    assert.match(ref, /^1\. .*No trusted preview\? Check out the branch and run `AGENTS\.md`'s dev command/m, `${tree}: step 1 needs a server without a trusted preview`);
    assert.match(ref, /`node \.agents\/skills\/ask\/scripts\/machine\.mjs port` prints one .*or says `wait` when none is free\./, `${tree}: the port pool can make step 1 wait`);
    assert.match(ref, /^3\. Click through every \*\*`agent`\*\* check yourself on desktop and phone sizes, the `test-by-hand-as-the-user` way/m, `${tree}: step 3 works the test-by-hand-as-the-user way`);
    assert.doesNotMatch(ref, /\]\([^)]*\.md\)/, "the reference links no further file to open");
  }
  for (const [file, route] of Object.entries(ROUTES)) {
    const lines = readFileSync(join(EXAMPLES, file), "utf8").split("\n").filter(Boolean);
    assert.ok(lines.includes(`Prompt: "${route.prompt}"`), `${file} records its prompt`);
    assert.equal(lines.find((l) => l.startsWith("$ ")), `$ cat .agents/skills/${SKILL}/SKILL.md`, `${file} starts at the real entry`);
    assert.ok(lines.every((l) => l.startsWith("$ ") || !/^[$+{[]/.test(l)), `${file}: plain loop log, only \`$ \` lines are calls`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-4: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
      assertRoute(replay(tree, join(EXAMPLES, file)), tree, route);
    });
  }
}

test("AC-12-4: both routes pay the qa entry and one pre-merge.md read; the walkthrough adds the hand-test entry and the post", () => {
  for (const tree of TREES) {
    const [first, second] = Object.keys(ROUTES).map((f) => replay(tree, join(EXAMPLES, f)).totals);
    const shared = bytes(tree, `${SKILL}/SKILL.md`) + bytes(tree, `${SKILL}/references/${REFERENCE}`);
    assert.equal(second.entryBytes + second.referenceBytes, shared);
    assert.equal(first.entryBytes + first.referenceBytes - shared, bytes(tree, `${HAND}/SKILL.md`) + bytes(tree, `${SKILL}/references/${REFERENCE}`));
    assert.deepEqual([first.entryReads, first.referenceReads, second.entryReads, second.referenceReads], [2, 2, 1, 1]);
  }
});

test("AC-12-4 catches: a walkthrough route that skips pre-merge.md, or bills it as a skill entry", () => {
  const dir = tmp("onrails-lean-pre-merge-");
  const original = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const variants = {
    omitted: original.replace(/^\$ sed .*pre-merge\.md\n/gm, ""),
    asEntry: original.replace(/^\$ sed .*pre-merge\.md$/m, `$ cat .agents/skills/${SKILL}/SKILL.md`),
  };
  for (const [name, text] of Object.entries(variants)) {
    assert.notEqual(text, original, name);
    put(dir, `${name}.txt`, text);
    for (const tree of TREES) {
      assert.throws(() => assertRoute(replay(tree, join(dir, `${name}.txt`)), tree, ROUTES["first.txt"]), /referenceReads|entryReads/, `${tree}: ${name}`);
    }
  }
  for (const tree of TREES) assertRoute(replay(tree, join(EXAMPLES, "first.txt")), tree, ROUTES["first.txt"]);
});
