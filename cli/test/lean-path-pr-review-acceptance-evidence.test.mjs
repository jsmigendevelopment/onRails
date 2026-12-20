// #3205 slice 1 (M1): the reading a reviewer does to check acceptance evidence, replayed through the existing
// scripts/lean/reference-cost.mjs (unchanged) against both skill trees. Synthetic plain loop logs only: nothing is run.
//
// The two prompts, both starting at the pr-review skill's real entry and ending at step 2:
// - first.txt, "Review PR #412. Its issue has one auto check, AC-412-1, proved by a unit test.":
//     pr-review/SKILL.md                            the skill entry
//     pr-review/references/acceptance-evidence.md   step 1, "Checking `auto` acceptance evidence ...? ... read
//                                                   `references/acceptance-evidence.md`", and its References row. It ends
//                                                   "Then go back to `pr-review` step 2.", in the entry already read.
// - second.txt, "Review PR #413. Its issue's only check, AC-413-1, is an agent walkthrough.":
//     pr-review/SKILL.md                            the skill entry; step 1 has no `auto` AC to prove and no test said to
//                                                   fail on main, so its condition and the reference are skipped.
// Shared cost: the entry, read once on each route. The routes differ by exactly acceptance-evidence.md. The verdict's
// review-posting.md is a later step, left out of both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/pr-review-acceptance-evidence");
const TREES = [".agents/skills", ".claude/skills"];
const SKILL = "pr-review";
const REFERENCE = "acceptance-evidence.md";
const ROUTES = {
  "first.txt": { prompt: "Review PR #412. Its issue has one auto check, AC-412-1, proved by a unit test.", reads: { [SKILL]: { entry: 1, references: [REFERENCE] } } },
  "second.txt": { prompt: "Review PR #413. Its issue's only check, AC-413-1, is an agent walkthrough.", reads: { [SKILL]: { entry: 1, references: [] } } },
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

test("AC-12-1: the routes follow the current pr-review entry and acceptance-evidence reference", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, `${SKILL}/SKILL.md`), "utf8");
    assert.match(entry, /^ {3}- \*\*Checking `auto` acceptance evidence, or tests fail on main\?\*\* Do this before any verdict: read `references\/acceptance-evidence\.md` and follow it\./m, `${tree}: step 1 selects the reference only for auto evidence or a red main`);
    assert.match(entry, /^\| `references\/acceptance-evidence\.md` \| You check `auto` acceptance evidence \(step 1\) or would say a test fails on main/m, `${tree}: the References row agrees`);
    assert.match(entry, /^2\. \*\*No test was weakened,\*\*/m, "the step the reference returns to lives in the entry");
    const ref = readFileSync(join(REPO, tree, `${SKILL}/references/${REFERENCE}`), "utf8");
    assert.match(ref, /^Load this from `pr-review` step 1 before you record any `auto` acceptance check/m);
    assert.match(ref, /^Then go back to `pr-review` step 2\.$/m);
    assert.doesNotMatch(ref, /\]\([^)]*\.md\)/, "the reference links no further file to open");
  }
  for (const [file, route] of Object.entries(ROUTES)) {
    const lines = readFileSync(join(EXAMPLES, file), "utf8").split("\n").filter(Boolean);
    assert.ok(lines.includes(`Prompt: "${route.prompt}"`), `${file} records its prompt`);
    const calls = lines.filter((l) => l.startsWith("$ "));
    assert.equal(calls[0], `$ cat .agents/skills/${SKILL}/SKILL.md`, `${file} starts at the real entry`);
    assert.ok(lines.every((l) => l.startsWith("$ ") || !/^[$+{[]/.test(l)), `${file}: plain loop log, only \`$ \` lines are calls`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-1: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
      assertRoute(replay(tree, join(EXAMPLES, file)), tree, route);
    });
  }
}

test("AC-12-1: both routes pay the shared entry; only the auto-check route adds acceptance-evidence.md", () => {
  for (const tree of TREES) {
    const [first, second] = Object.keys(ROUTES).map((f) => replay(tree, join(EXAMPLES, f)).totals);
    const entry = bytes(tree, `${SKILL}/SKILL.md`);
    assert.equal(second.entryBytes + second.referenceBytes, entry);
    assert.equal(first.entryBytes + first.referenceBytes - entry, bytes(tree, `${SKILL}/references/${REFERENCE}`));
    assert.deepEqual([first.referenceReads, second.referenceReads], [1, 0]);
  }
});

test("AC-12-1 catches: an auto-check route that skips acceptance-evidence.md, or bills it as a skill entry", () => {
  const dir = tmp("onrails-lean-acceptance-evidence-");
  const original = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const variants = {
    omitted: original.replace(/^\$ cat .*acceptance-evidence\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*acceptance-evidence\.md$/m, `$ cat .agents/skills/${SKILL}/SKILL.md`),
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
