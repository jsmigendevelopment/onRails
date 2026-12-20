// #3201 slice 2: replays two saved stack-tanstack-start routes for a command, through scripts/lean/reference-cost.mjs
// (unchanged), once per skill tree. Synthetic logs only: no scenario run, no model call.
//
// Route 1, scripts/lean/examples/stack-tanstack-start-tanstack-hotkeys/first.txt: a command needs keyboard shortcuts
// (the note editor's Save button also gets Mod+S and a ? cheat sheet; the issue's Recipes: line says hotkeys; the
// shortcut calls the existing save handler, so no route, loader, query or write changes).
//   stack-tanstack-start/SKILL.md                         the skill entry
//   stack-tanstack-start/references/tanstack/hotkeys.md   the References row "references/tanstack/<name>.md: An
//                                                         issue's Recipes: line names it". The recipe is already
//                                                         picked, so tanstack/README.md ("Picking a recipe") is not read
// Route 2, second.txt: the command only needs a button (a Copy link button; no shortcut asked for; no Recipes: line).
//   stack-tanstack-start/SKILL.md                         the skill entry
//   (routes-data.md skipped: "Other changes (copy, styles, a static component) skip it"; no recipe is named, so no
//   references/tanstack/ file; hotkeys.md's own rule agrees a shortcut is optional: "A shortcut is never the only way")
// Shared cost: stack-tanstack-start/SKILL.md, read once on each route. The routes differ by exactly hotkeys.md. Neither
// route is slice 0, inspects a bundled feature, diagnoses a lint result, changes a budget or binding, or applies an
// add-on, so none of those references is opened.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/stack-tanstack-start-tanstack-hotkeys");
const TREES = [".agents/skills", ".claude/skills"];
const SKILL = "stack-tanstack-start";
const RECIPE = "references/tanstack/hotkeys.md";
const ROUTES = {
  "first.txt": { [SKILL]: { entry: 1, references: ["tanstack/hotkeys.md"] } },
  "second.txt": { [SKILL]: { entry: 1, references: [] } },
};
const SHARED = [`${SKILL}/SKILL.md`];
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

test("AC-12-2: the route choices match the current stack-tanstack-start entry and hotkeys recipe", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, SKILL, "SKILL.md"), "utf8");
    const readme = readFileSync(join(REPO, tree, SKILL, "references/tanstack/README.md"), "utf8");
    const ref = readFileSync(join(REPO, tree, SKILL, RECIPE), "utf8");
    assert.match(skill, /\| `references\/tanstack\/<name>\.md` \| An issue's `Recipes:` line names it\./, `${tree}: the References row picks a recipe from the Recipes: line`);
    assert.match(skill, /\| `references\/tanstack\/README\.md` \| Picking a recipe/, `${tree}: README is for picking a recipe, not for one already named`);
    assert.match(skill, /Other changes \(copy, styles, a static component\) skip it\./, `${tree}: a plain button skips routes-data.md`);
    assert.match(readme, /\[`hotkeys\.md`\]\(hotkeys\.md\) \| keyboard shortcuts \|/, `${tree}: hotkeys.md is the keyboard-shortcut recipe`);
    assert.match(ref, /^Load with an issue whose `Recipes:` line says `hotkeys`: keyboard shortcuts\./m, `${tree}: hotkeys.md is loaded for keyboard shortcuts`);
    assert.match(ref, /\*\*Every shortcut has a visible alternative\*\* \(a button or menu item\)\. A shortcut is never the only way\./, `${tree}: a button alone is a complete command`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-2: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-12-2: both routes carry the shared stack entry; only the shortcut route adds hotkeys.md", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    assert.equal(second.totals.entryBytes + second.totals.referenceBytes, shared);
    assert.equal(first.totals.entryBytes + first.totals.referenceBytes - shared, bytes(tree, `${SKILL}/${RECIPE}`));
    assert.deepEqual([first.skills[SKILL].referenceReads, second.skills[SKILL].referenceReads], [1, 0]);
  }
});

test("AC-12-2 catches: a shortcut route without the hotkeys read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-hotkeys-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const want = expected(tree, SKILL, ROUTES["first.txt"][SKILL]);
  const variants = {
    omitted: original.replace(/^\$ cat .*tanstack\/hotkeys\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*tanstack\/hotkeys\.md$/m, `$ cat .agents/skills/${SKILL}/SKILL.md`),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills[SKILL];
  assert.notDeepEqual(omitted, want, "a shortcut route that skips hotkeys.md must not pass as route 1");
  assert.equal(omitted.referenceReads, 0);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills[SKILL], want, "hotkeys.md priced as another entry must not pass as route 1");
  assert.deepEqual([asEntry.skills[SKILL].entryReads, asEntry.totals.referenceBytes], [2, 0]);
});
