// #3093 slice 4 (M1): shorten the lookup from a requirement to its recipe list.
//
// Task cost = the bytes of `issues`'s references/recipes.md, which a session writing issues opens at step 12 when the
// work needs a kit default library. It is not loaded at startup, so startup bytes are unchanged
// (`node scripts/lean/context-size.mjs --json` measures that). The compact form must keep every requirement-to-recipe
// mapping, the routing trio (`start`, `router`, `query`) on one line, the comma-separated example, the recipe path the
// builder loads, and step 12's rules (recipes don't count toward the three skills; the first issue needing a library
// installs it with `dependencies`). The complete example is an issue that needs both a form and a table: its
// `Recipes:` line, built from the mapping, must name recipes that exist in both trees and say they load for that name.
// The missing case drops one required part and must be caught.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const REFERENCE = "issues/references/recipes.md";
// The reference's UTF-8 bytes on aimain before this slice (b5999745), the same in both trees.
const BYTES_BEFORE = 699;

// Every requirement and the recipe names it maps to. The trio stays together on one line.
const MAPPING = {
  "a form": ["form"],
  "a data grid": ["table"],
  "a chart": ["charts"],
  "rendered Markdown": ["markdown"],
  "code highlighting": ["highlight"],
  "a long list": ["virtual"],
  "keyboard shortcuts": ["hotkeys"],
  "TanStack Start route, URL-state and server-data work": ["start", "router", "query"],
};

// What must stay explicit besides the mapping, grouped by what AC-12-4 names.
const REQUIRED = {
  "when to load": ["Load at step 12, when the work needs a kit default library."],
  "recipe path": ["`.agents/skills/stack-tanstack-start/references/tanstack/<name>.md`"],
  "routing trio": ["- TanStack Start route, URL-state and server-data work: `start`, `router`, `query`"],
  "form and table example": ["`Recipes: form, table`"],
  "step 12 rules": [
    "Step 12's rules: recipes don't count toward the three skills;",
    "the first issue needing a library installs it (add `dependencies` to its `Skills:` line).",
  ],
};
const ALL = Object.values(REQUIRED).flat();

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const size = Buffer.byteLength(read(tree, rel), "utf8");
  assert.equal(size, statSync(join(REPO, tree, rel)).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

/** The mapping as the reference states it: `- <requirement>: `a`, `b`` lines. */
function mapping(text) {
  const out = {};
  for (const line of text.split("\n")) {
    const m = /^- (.+?): ((?:`[a-z]+`(?:, )?)+)$/.exec(line);
    if (m) out[m[1]] = [...m[2].matchAll(/`([a-z]+)`/g)].map((x) => x[1]);
  }
  return out;
}

/** Everything the compact form must keep that `text` lost. */
function missing(text) {
  const lost = ALL.filter((line) => !text.includes(line));
  const got = mapping(text);
  for (const [need, names] of Object.entries(MAPPING)) {
    if (JSON.stringify(got[need]) !== JSON.stringify(names)) lost.push(`${need}: ${names.join(", ")}`);
  }
  return lost;
}

/** The `Recipes:` line for an issue with these requirements, built from the reference's own mapping and separator. */
function recipesLine(text, needs) {
  const got = mapping(text);
  const sep = /`Recipes: form(, ?)table`/.exec(text)?.[1];
  assert.ok(sep, "the reference shows the comma-separated form");
  return `Recipes: ${needs.flatMap((need) => got[need] ?? []).join(sep)}`;
}

test("AC-12-4: both host copies are identical, keep every mapping and rule and are smaller than before", () => {
  const [a, b] = TREES.map((tree) => read(tree, REFERENCE));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, REFERENCE);
    assert.deepEqual(missing(text), [], `${tree}: nothing required is lost`);
    assert.deepEqual(mapping(text), MAPPING, `${tree}: exactly the kit's recipe mapping`);
    const after = bytes(tree, REFERENCE);
    assert.ok(after < BYTES_BEFORE, `${tree}: ${after} B < ${BYTES_BEFORE} B`);
  }
});

test("AC-12-4: an issue needing a form and a table gets `Recipes: form, table`, and both recipes load in each tree", () => {
  const text = read(TREES[0], REFERENCE);
  const line = recipesLine(text, ["a form", "a data grid"]);
  assert.equal(line, "Recipes: form, table");
  const path = /`\.agents\/skills\/(stack-tanstack-start\/references\/tanstack)\/<name>\.md`/.exec(text)?.[1];
  assert.ok(path, "the reference names the recipe folder");
  for (const tree of TREES) {
    for (const name of line.slice("Recipes: ".length).split(", ")) {
      const file = join(REPO, tree, path, `${name}.md`);
      assert.ok(existsSync(file), `${tree}: recipe ${name} exists`);
      assert.match(readFileSync(file, "utf8"), new RegExp(`\`Recipes:\` line says \`${name}\``), `${tree}: ${name}.md loads for \`${name}\``);
    }
  }
  // Every name the reference maps resolves to a recipe, the trio included.
  for (const name of Object.values(mapping(text)).flat()) {
    for (const tree of TREES) assert.ok(existsSync(join(REPO, tree, path, `${name}.md`)), `${tree}: recipe ${name} exists`);
  }
});

test("AC-12-4 catches: a shorter reference that drops a mapping, the trio or an install rule, or differing copies", () => {
  const text = read(TREES[0], REFERENCE);
  const cuts = [
    ["the form mapping", text.replace("- a form: `form`\n", "")],
    ["the data grid mapping", text.replace("- a data grid: `table`\n", "")],
    ["the long list mapping", text.replace("- a long list: `virtual`\n", "")],
    ["one of the routing trio", text.replace(", `router`", "")],
    ["the recipe path", text.replace("; the builder loads `.agents/skills/stack-tanstack-start/references/tanstack/<name>.md`", "")],
    ["the three-skills rule", text.replace(" recipes don't count toward the three skills;", "")],
    ["the first installation rule", text.replace(" the first issue needing a library installs it (add `dependencies` to its `Skills:` line).", "")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(text), `dropping ${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `dropping ${name} is caught`);
  }
  const noTable = text.replace("- a data grid: `table`\n", "");
  assert.notEqual(recipesLine(noTable, ["a form", "a data grid"]), "Recipes: form, table", "a lost mapping changes the issue's line");
  const drifted = text.replace("Comma-separate:", "Separate with commas:");
  assert.notEqual(drifted, read(TREES[1], REFERENCE), "a differing host copy is caught by the identity check");
});
