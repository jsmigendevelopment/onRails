// #3248 slice 4 (M1): distinguish an existing project file from a kit copy.
//
// Route (current instructions): `join` step 8 ("One short `AGENTS.md`") is already in view, and it says when to open
// references/kit-copies.md: "Kit copies next to the person's files? Open `references/kit-copies.md` now". The reference
// used to open by restating that condition and step 8's "Merge, don't overwrite, and show the diff before you commit";
// both already sit in step 8 and in the reference's own step 3, so the intro now names only the step and the merge rule.
// The table of both filename generations, the both-names rule, the merge-then-delete step, the list of other copies
// and the show-the-diff-before-commit step are unchanged.
//
// Task cost = join step 8 (unchanged) + the reference when the kit left copies; step 8 alone when it left none. The
// reference is not loaded at startup, so startup bytes are unchanged (`node scripts/lean/context-size.mjs --json`
// measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const REF = "join/references/kit-copies.md";
const SKILL = "join/SKILL.md";
// The reference's UTF-8 bytes on aimain before this slice (1f6a2cdf), the same in both trees.
const BYTES_BEFORE = 936;

// Both generations of filenames, exactly as the baseline table offered them: [current name, name before the rename].
const PAIRS = [
  ["AGENTS.onrails.md", "AGENTS.kit.md"],
  ["*.onrails-new", "*.kit-new"],
  [".codex/config.onrails.toml", ".codex/config.kit.toml"],
];

// What the reference must keep to act on a copy of either generation.
const INLINE = [
  "# Kit copies next to the person's files",
  "Step 8 of `join`.",
  "Merge, don't overwrite.",
  "## Where the kit's copies are",
  "| The kit's copy | Name before the rename to onRails |",
  "Look for both names, and treat the older ones the same way.",
  "## Presenting the differences",
  "1. **`AGENTS.md`.** If the kit's `AGENTS.onrails.md` is next to it, merge that in: the kit's standing rules, the always-stop list and the commands table. Then delete the copy.",
  "2. **The other copies.** List each one the kit left next to the person's files, with the file it sits beside, for them to compare.",
  "3. **Show the diff.** Show the person the `AGENTS.md` diff and the list before you commit.",
];

// What the reference may drop only because join step 8, the reference's one loader, already carries it.
const IN_STEP_8 = [
  "**One short `AGENTS.md`.**",
  "merge the kit's standing rules, the always-stop list and the commands table into it. Don't overwrite it.",
  "Kit copies next to the person's files? Open `references/kit-copies.md` now",
  "Show the person the diff before you commit.",
];

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");

/** UTF-8 bytes of a text, and of a kit file cross-checked against the file system. */
const size = (text) => Buffer.byteLength(text, "utf8");
function bytes(tree, rel) {
  const n = size(read(tree, rel));
  assert.equal(n, statSync(join(REPO, tree, rel)).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return n;
}

/** join step 8's text, up to step 9. */
function step8(tree) {
  const m = read(tree, SKILL).match(/^8\. \*\*One short[\s\S]*?(?=^9\. )/m);
  assert.ok(m, `${tree}: join has step 8`);
  return m[0];
}

const missing = (text) => [...INLINE, ...PAIRS.map(([a, b]) => `| \`${a}\` | \`${b}\` |`)].filter((l) => !text.includes(l));

/** The table rows the reference offers: [current, older]. */
const pairs = (text) => [...text.matchAll(/^\| `([^`]+)` \| `([^`]+)` \|$/gm)].map((m) => [m[1], m[2]]);

/** Does a table name (a path, or `*` + suffix) match a file in the repo? */
const matches = (name, file) => (name.startsWith("*") ? file.endsWith(name.slice(1)) : file === name);

/**
 * What a reader does with one repo, following the reference's table: each file is the person's own or a kit copy
 * (current or older generation); the AGENTS.md copy is merged then deleted, the others listed beside their file.
 */
function triage(text, files) {
  const rows = pairs(text);
  const out = { merge: [], list: [], own: [] };
  for (const file of files) {
    const row = rows.find(([cur, old]) => matches(cur, file) || matches(old, file));
    if (!row) out.own.push(file);
    else if (row[0] === "AGENTS.onrails.md") out.merge.push(file);
    else out.list.push(file);
  }
  return out;
}

// A realistic repo with renamed (older-generation) sidecars, a nearby alternative with current names, and a repo whose
// AGENTS.md is the person's own with no kit copies (the reference is not opened).
const CASES = [
  {
    prompt: "I just joined this project; it was set up with the kit before the rename",
    files: ["AGENTS.md", "AGENTS.kit.md", "README.md", "CLAUDE.md.kit-new", ".codex/config.toml", ".codex/config.kit.toml"],
    want: { merge: ["AGENTS.kit.md"], list: ["CLAUDE.md.kit-new", ".codex/config.kit.toml"] },
  },
  {
    prompt: "Onboard me; the kit just left copies next to my files",
    files: ["AGENTS.md", "AGENTS.onrails.md", "CLAUDE.md", "CLAUDE.md.onrails-new", ".codex/config.onrails.toml"],
    want: { merge: ["AGENTS.onrails.md"], list: ["CLAUDE.md.onrails-new", ".codex/config.onrails.toml"] },
  },
  { prompt: "Onboard me; we already have our own AGENTS.md", files: ["AGENTS.md", "CLAUDE.md", "README.md"], want: { merge: [], list: [] } },
];

test("AC-12-4: both host copies are identical and keep both filename generations, the merge and the pre-commit diff", () => {
  const [a, b] = TREES.map((tree) => read(tree, REF));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, REF);
    assert.deepEqual(missing(text), [], `${tree}: nothing required is missing`);
    assert.deepEqual(pairs(text), PAIRS, `${tree}: every row, both generations`);
    const at = (l) => text.indexOf(l);
    assert.ok(at(INLINE[6]) < at(INLINE[7]) && at(INLINE[7]) < at(INLINE[8]) && at(INLINE[8]) < at(INLINE[9]), `${tree}: merge, list, then diff before commit`);
    const step = step8(tree);
    for (const line of IN_STEP_8) assert.ok(step.includes(line), `${tree}: join step 8 keeps "${line}"`);
  }
});

test("AC-12-4: a repo with renamed or current sidecars reads step 8 plus the smaller reference; a repo without them reads step 8 only", () => {
  for (const tree of TREES) {
    const after = bytes(tree, REF);
    assert.ok(after < BYTES_BEFORE, `${tree}: reference ${after} B < ${BYTES_BEFORE} B`);
    const step = size(step8(tree));
    for (const { prompt, files, want } of CASES) {
      const text = read(tree, REF);
      const got = triage(text, files);
      assert.deepEqual({ merge: got.merge, list: got.list }, want, `${tree} "${prompt}": copies sorted from the person's files`);
      assert.ok(got.own.includes("AGENTS.md"), `${tree} "${prompt}": the existing AGENTS.md is the person's, not a copy`);
      const hasCopies = got.merge.length + got.list.length > 0;
      const cost = step + (hasCopies ? after : 0);
      const before = step + (hasCopies ? BYTES_BEFORE : 0);
      if (hasCopies) assert.ok(cost < before, `${tree} "${prompt}": ${cost} B < ${before} B`);
      else assert.equal(cost, before, `${tree} "${prompt}": step 8 alone, unchanged`);
    }
  }
});

test("AC-12-4 catches: a shorter reference that drops a generation, the merge, the comparison or the diff, or differing host copies", () => {
  const text = read(TREES[0], REF);
  const cuts = [
    ["a dropped older generation", text.replace("Look for both names, and treat the older ones the same way.\n", "")],
    ["a dropped row", text.replace("| `*.onrails-new` | `*.kit-new` |\n", "")],
    ["a dropped merge", text.replace(" merge that in: the kit's standing rules, the always-stop list and the commands table.", "")],
    ["a dropped delete", text.replace(" Then delete the copy.", "")],
    ["a dropped comparison", text.replace(", with the file it sits beside, for them to compare", "")],
    ["a dropped pre-commit diff", text.replace("3. **Show the diff.** Show the person the `AGENTS.md` diff and the list before you commit.\n", "")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(size(cut) < size(text), `${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `${name} is caught`);
  }
  // Without the row, a renamed sidecar reads as the person's own file.
  assert.deepEqual(triage(cuts[1][1], CASES[0].files).list, [".codex/config.kit.toml"], "the dropped row leaves CLAUDE.md.kit-new unsorted");
  const drifted = text.replace("for them to compare", "for review");
  assert.notEqual(drifted, read(TREES[1], REF), "a differing host copy is caught by the identity check");
});
