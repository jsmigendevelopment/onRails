// #3205 slice 3 (M1): the reading that preparing a verdict adds to checking the diff, replayed through the existing
// scripts/lean/reference-cost.mjs (unchanged) against both skill trees. Synthetic plain loop logs only: nothing is run.
//
// The two prompts, both on the normal lane, both a text-only diff with one `auto` AC, both from the real entry:
// - first.txt, "Review PR #425 on the normal lane. It rewords a skill's text; AC-425-1 is an auto check. Start with the
//   changed files.":
//     pr-review/SKILL.md                            the skill entry
//     pr-review/references/acceptance-evidence.md   step 1: the diff has an `auto` AC, so its evidence is checked
//     (the route ends at step 5, the code rules: no verdict is prepared, so review-posting.md is not opened)
// - second.txt, "Review PR #426 on the normal lane. It rewords a skill's text; AC-426-1 is an auto check. Post the
//   verdict.":
//     pr-review/SKILL.md                            the skill entry
//     pr-review/references/acceptance-evidence.md   step 1, as above: required on both routes, so counted on both
//     (step 6 skipped: a text-only diff skips the app conventions checklist)
//     pr-review/references/review-posting.md        Verdict, "When you prepare a normal-lane verdict, read
//                                                   `references/review-posting.md` before you draft it", and its
//                                                   References row. No findings, so its "Which path" stops after the
//                                                   posting check: one call, before "Findings path".
// Shared cost: the entry and acceptance-evidence.md, read once on each route. The routes differ by exactly
// review-posting.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/pr-review-review-posting");
const TREES = [".agents/skills", ".claude/skills"];
const SKILL = "pr-review";
const REFERENCE = "review-posting.md";
const ROUTES = {
  "first.txt": { prompt: "Review PR #425 on the normal lane. It rewords a skill's text; AC-425-1 is an auto check. Start with the changed files.", reads: { [SKILL]: { entry: 1, references: ["acceptance-evidence.md"] } } },
  "second.txt": { prompt: "Review PR #426 on the normal lane. It rewords a skill's text; AC-426-1 is an auto check. Post the verdict.", reads: { [SKILL]: { entry: 1, references: ["acceptance-evidence.md", REFERENCE] } } },
};
const SHARED = [`${SKILL}/SKILL.md`, `${SKILL}/references/acceptance-evidence.md`];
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

test("AC-12-3: the routes follow the current pr-review entry and review-posting reference", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, `${SKILL}/SKILL.md`), "utf8");
    assert.match(entry, /^ {3}- \*\*Checking `auto` acceptance evidence, or tests fail on main\?\*\* Do this before any verdict: read `references\/acceptance-evidence\.md`/m, `${tree}: step 1 selects acceptance-evidence.md for an auto AC`);
    assert.match(entry, /A diff of docs, instruction files or issue templates only skips it\.$/m, `${tree}: step 6 skips the checklist for a text-only diff`);
    assert.match(entry, /^\*\*Normal-lane findings and posting check\.\*\* When you prepare a normal-lane verdict, read `references\/review-posting\.md` before you draft it/m, `${tree}: the Verdict section selects the reference`);
    assert.ok(entry.indexOf("## Verdict") > entry.indexOf("5. **Code rules.**"), `${tree}: the verdict comes after the code rules`);
    assert.match(entry, /^\| `references\/review-posting\.md` \| You prepare a normal-lane verdict/m, `${tree}: the References row agrees`);
    const ref = readFileSync(join(REPO, tree, `${SKILL}/references/${REFERENCE}`), "utf8");
    assert.match(ref, /^\*\*Which path\.\*\* No findings: stop after the posting check\./m, `${tree}: a clean verdict stops before the findings path`);
    assert.ok(ref.indexOf("**Normal-lane posting check.**") < ref.indexOf("## Findings path"), `${tree}: the posting check precedes the findings path`);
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
    test(`AC-12-3: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
      assertRoute(replay(tree, join(EXAMPLES, file)), tree, route);
    });
  }
}

test("AC-12-3: both routes pay the entry and acceptance-evidence.md; only the verdict route adds review-posting.md", () => {
  for (const tree of TREES) {
    const [first, second] = Object.keys(ROUTES).map((f) => replay(tree, join(EXAMPLES, f)).totals);
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    assert.equal(first.entryBytes + first.referenceBytes, shared);
    assert.equal(second.entryBytes + second.referenceBytes - shared, bytes(tree, `${SKILL}/references/${REFERENCE}`));
    assert.deepEqual([first.referenceReads, second.referenceReads], [1, 2]);
  }
});

test("AC-12-3 catches: a verdict route that skips review-posting.md, or bills it as a skill entry", () => {
  const dir = tmp("onrails-lean-review-posting-");
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const variants = {
    omitted: original.replace(/^\$ sed .*review-posting\.md\n/m, ""),
    asEntry: original.replace(/^\$ sed .*review-posting\.md$/m, `$ cat .agents/skills/${SKILL}/SKILL.md`),
  };
  for (const [name, text] of Object.entries(variants)) {
    assert.notEqual(text, original, name);
    put(dir, `${name}.txt`, text);
    for (const tree of TREES) {
      assert.throws(() => assertRoute(replay(tree, join(dir, `${name}.txt`)), tree, ROUTES["second.txt"]), /referenceReads|entryReads/, `${tree}: ${name}`);
    }
  }
  for (const tree of TREES) assertRoute(replay(tree, join(EXAMPLES, "second.txt")), tree, ROUTES["second.txt"]);
});
