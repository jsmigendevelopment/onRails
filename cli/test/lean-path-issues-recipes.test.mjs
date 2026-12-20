// #3272 slice 2: replays two saved issue-writing routes through scripts/lean/reference-cost.mjs (unchanged), once per
// skill tree. Synthetic logs only: no scenario run, no model call, no issue written.
//
// Both routes start at the same entry and read the same files up to step 12, where they differ.
// Route 1, scripts/lean/examples/issues-recipes/first.txt: a plain change (new copy) that needs no default library.
//   issues/SKILL.md                     the skill entry
//   issues/references/sizing.md         step 6: every new issue scores its complexity, and the references row
//                                       loads sizing.md for "scoring an issue's complexity"
//   (step 12 does not apply: no default library, so no Recipes line and no recipes.md)
// Route 2, second.txt: a change that uses a default library (a form).
//   issues/SKILL.md                     the skill entry
//   issues/references/sizing.md         step 6, as on route 1
//   issues/references/recipes.md        step 12, "when the work needs one of the kit's default libraries":
//                                       recipes.md maps the library to the name on the Recipes line
// Why they differ: only step 12's condition (the work needs a kit default library) separates them, so route 2 costs
// exactly recipes.md more. Each route stops at step 12; the builder's later recipe read and step 13's fresh
// consistency agent are left out of both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/issues-recipes");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": { issues: { entry: 1, references: ["sizing.md"] } },
  "second.txt": { issues: { entry: 1, references: ["sizing.md", "recipes.md"] } },
};
const SHARED = ["issues/SKILL.md", "issues/references/sizing.md"];
const RECIPES = "issues/references/recipes.md";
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

/** The skill files a saved route reads, in the order its `$ cat` lines read them. */
const readsInOrder = (file) =>
  [...readFileSync(join(EXAMPLES, file), "utf8").matchAll(/^\$ cat \.agents\/skills\/(.+)$/gm)].map((m) => m[1]);

test("AC-issues-2: the route choices match the current issues skill and its recipes and sizing references", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, "issues/SKILL.md"), "utf8");
    const recipes = readFileSync(join(REPO, tree, RECIPES), "utf8");
    assert.match(skill, /12\. \*\*Recipes line:\*\* when the work needs one of the kit's default libraries, name its recipe on a `Recipes:` line/, `${tree}: step 12 is conditional on a default library`);
    assert.match(skill, /`references\/recipes\.md` maps each library to its recipe\./, `${tree}: step 12 sends you to recipes.md`);
    assert.match(skill, /^\| `references\/recipes\.md` \| Step 12: the work needs one of the kit's default libraries\. \|$/m, `${tree}: the references row loads recipes.md only for a default library`);
    assert.match(skill, /6\. \*\*Complexity and size\.\*\* Write `Complexity: <1–10> · <one-line reason>`/, `${tree}: step 6 scores every issue`);
    assert.match(skill, /^\| `references\/sizing\.md` \| Step 6: scoring an issue's complexity, or correcting a Size line the check refused\. \|$/m, `${tree}: scoring loads sizing.md on both routes`);
    assert.match(recipes, /^Load at step 12, when the work needs a kit default library\./m, `${tree}: recipes.md states its own load condition`);
    assert.match(recipes, /^- a form: `form`$/m, `${tree}: route 2's form maps to the form recipe`);
  }
});

test("AC-issues-2: both saved routes start at the same entry and read the shared files in order before they differ", () => {
  const [first, second] = ["first.txt", "second.txt"].map(readsInOrder);
  assert.deepEqual(first, ["issues/SKILL.md", "issues/references/sizing.md"]);
  assert.deepEqual(second, ["issues/SKILL.md", "issues/references/sizing.md", "issues/references/recipes.md"]);
  assert.deepEqual(second.slice(0, first.length), first, "route 2 shares route 1's reads up to step 12");
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-issues-2: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-issues-2: route 2 includes recipes.md, route 1 omits it, and the signed difference is exactly its size", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    assert.equal(total(first), shared, `${tree}: route 1 is the entry plus sizing.md`);
    assert.equal(total(second), shared + bytes(tree, RECIPES), `${tree}: route 2 adds recipes.md`);
    assert.equal(total(second) - total(first), bytes(tree, RECIPES), `${tree}: signed difference`);
    assert.ok(bytes(tree, RECIPES) > 0);
    assert.deepEqual([first.totals.entryReads, second.totals.entryReads], [1, 1]);
    assert.deepEqual([first.totals.referenceReads, second.totals.referenceReads], [1, 2]);
  }
});

test("AC-issues-2 catches: a route that skips recipes.md, or counts only the entry file, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-issues-recipes-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "issues", ROUTES["second.txt"].issues);
  const variants = {
    skipped: original.replace(/^\$ cat .*recipes\.md\n/m, ""),
    entryOnly: original.replace(/^\$ cat .*references\/.*\n/gm, ""),
  };
  assert.notEqual(variants.skipped, original);
  assert.notEqual(variants.entryOnly, original);
  const skipped = replayText(variants.skipped).skills.issues;
  assert.notDeepEqual(skipped, want, "a route that skips the conditional read must not pass as route 2");
  assert.deepEqual(skipped, expected(tree, "issues", ROUTES["first.txt"].issues), "skipping recipes.md collapses route 2 into route 1");
  const entryOnly = replayText(variants.entryOnly).skills.issues;
  assert.notDeepEqual(entryOnly, want, "counting only the entry file must not pass as route 2");
  assert.deepEqual([entryOnly.entryReads, entryOnly.referenceReads, entryOnly.referenceBytes], [1, 0, 0]);
});
