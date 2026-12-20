// #3205 slice 2 (M1): the reading an app diff adds to a review, replayed through the existing
// scripts/lean/reference-cost.mjs (unchanged) against both skill trees. Synthetic plain loop logs only: nothing is run.
//
// The two prompts, both on the normal lane, both starting at the pr-review skill's real entry and ending after step 6:
// - first.txt, "Review PR #420. It fixes a wording mistake in a skill's text; AC-420-1 is an auto check on that line.":
//     pr-review/SKILL.md                                 the skill entry
//     pr-review/references/acceptance-evidence.md        step 1: the diff has an `auto` AC, so its evidence is checked
//     (step 6 skipped: "A diff of docs, instruction files or issue templates only skips it.")
// - second.txt, "Review PR #421. The list screen gets a new empty state; AC-421-1 is an auto check on it.":
//     pr-review/SKILL.md                                 the skill entry
//     pr-review/references/acceptance-evidence.md        step 1, as above: required on both routes, so counted on both
//     pr-review/references/app-conventions-checklist.md  step 6, "Diff includes app code ...? Read
//                                                        `references/app-conventions-checklist.md`", and its References
//                                                        row. Its "Where to stop" line keeps a new empty state to one
//                                                        section, read in the same call as the intro.
// Shared cost: the entry and acceptance-evidence.md, read once on each route. The routes differ by exactly
// app-conventions-checklist.md. The verdict's review-posting.md is a later step, left out of both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/pr-review-app-conventions-checklist");
const TREES = [".agents/skills", ".claude/skills"];
const SKILL = "pr-review";
const REFERENCE = "app-conventions-checklist.md";
const ROUTES = {
  "first.txt": { prompt: "Review PR #420. It fixes a wording mistake in a skill's text; AC-420-1 is an auto check on that line.", reads: { [SKILL]: { entry: 1, references: ["acceptance-evidence.md"] } } },
  "second.txt": { prompt: "Review PR #421. The list screen gets a new empty state; AC-421-1 is an auto check on it.", reads: { [SKILL]: { entry: 1, references: ["acceptance-evidence.md", REFERENCE] } } },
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

test("AC-12-2: the routes follow the current pr-review entry and app conventions checklist", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, `${SKILL}/SKILL.md`), "utf8");
    assert.match(entry, /^ {3}- \*\*Checking `auto` acceptance evidence, or tests fail on main\?\*\* Do this before any verdict: read `references\/acceptance-evidence\.md`/m, `${tree}: step 1 selects acceptance-evidence.md for an auto AC`);
    assert.match(entry, /^ {3}- \*\*Diff includes app code\*\* \(source, UI, routes, API, schema, migrations, or env or config the app reads\)\? Read `references\/app-conventions-checklist\.md`/m, `${tree}: step 6 selects the checklist for app code`);
    assert.match(entry, /A diff of docs, instruction files or issue templates only skips it\.$/m, `${tree}: step 6 skips it for a text-only diff`);
    assert.match(entry, /^\| `references\/app-conventions-checklist\.md` \| The diff includes app code \(step 6\)/m, `${tree}: the References row agrees`);
    const ref = readFileSync(join(REPO, tree, `${SKILL}/references/${REFERENCE}`), "utf8");
    assert.match(ref, /^\*\*Where to stop\.\*\* A view gains or changes a loading state \(a loader prefetch, a skeleton, an empty or error state\)\? Read \[Errors, loading and UI layers\]/m, `${tree}: an empty state stops at one section`);
    assert.match(ref, /^## Errors, loading and UI layers$/m);
    assert.doesNotMatch(ref, /\]\((?!#)[^)]*\.md\)/, "the checklist links no further skill file to open");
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
    test(`AC-12-2: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
      assertRoute(replay(tree, join(EXAMPLES, file)), tree, route);
    });
  }
}

test("AC-12-2: both routes pay the entry and acceptance-evidence.md; only the screen route adds the checklist", () => {
  for (const tree of TREES) {
    const [first, second] = Object.keys(ROUTES).map((f) => replay(tree, join(EXAMPLES, f)).totals);
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    assert.equal(first.entryBytes + first.referenceBytes, shared);
    assert.equal(second.entryBytes + second.referenceBytes - shared, bytes(tree, `${SKILL}/references/${REFERENCE}`));
    assert.deepEqual([first.referenceReads, second.referenceReads], [1, 2]);
  }
});

test("AC-12-2 catches: a screen route that skips the checklist, or bills it as a skill entry", () => {
  const dir = tmp("onrails-lean-app-conventions-");
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const variants = {
    omitted: original.replace(/^\$ sed .*app-conventions-checklist\.md\n/m, ""),
    asEntry: original.replace(/^\$ sed .*app-conventions-checklist\.md$/m, `$ cat .agents/skills/${SKILL}/SKILL.md`),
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
