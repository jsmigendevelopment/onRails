// #3247 slice 3 (M1): find approved tokens and layout sources together.
//
// Route: a builder resuming an approved screen reads `docs/design.md`, made from `idea`'s templates/design.md (`build`
// step 1). For this task the reader needs the intro (the sources, both wireframe stages, the invent-nothing rule), the
// "Look and feel" rules and theme tokens (not the person's filled-in table rows), and the "Screens" section. The intro now
// names both stages and their files in one sentence, so the layout source and the token source are found together.
//
// Task cost = those parts of the template. Whole-file bytes are reported too. The template is not loaded at startup, so
// startup bytes are unchanged (`node scripts/lean/context-size.mjs --json` measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const DESIGN = "idea/templates/design.md";
// UTF-8 bytes on aimain before this slice (1f6a2cdf), the same in both trees: whole file, and the task path.
const FILE_BEFORE = 1520;
const TASK_BEFORE = 1153;

// Stable headings, in order.
const HEADINGS = ["# Design", "## Look and feel", "## Schema", "## API contracts", "## Screens", "### <Screen name>"];

// The API table header, outside the task path but kept in the file.
const API = "| Route or action | Input | Output | Who may call it |";

// Every "Look and feel" field the grill fills in (machine-readable rows), in order.
const FIELDS = [
  "Feel, in three words",
  "Apps or sites they like, and why",
  "Logo, brand colours, fonts (with file paths)",
  "Light, dark or both",
  "Density",
  "Voice of the copy",
  "Avoid",
];

// What a builder resuming an approved screen must still find.
const REQUIRED = [
  "invent nothing",
  "approved by the person",
  "`idea`'s `references/grill.md`",
  "stage 1 layout (`references/wireframes-layout.md`)",
  "stage 2 tokens and detail (`references/wireframes-detail.md`)",
  "schema and API from the pyramid plan",
  "Builders use only the stage 2 tokens.",
  "**Theme tokens** (stage 2):",
  "contrast checked in light and in dark",
  "radius, font families, type scale, spacing, motion",
  "empty, error and loading states",
  "Stage 1 layout, stage 2 detail.",
  "Clickable prototype: `wireframes/index.html`",
  "Changes go back through approval.",
  "- What's on it:",
  "- What each action does:",
  "- Empty, loading and error states:",
];

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");

function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(read(tree, rel), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

/** The parts a builder resuming an approved screen reads: intro, "Look and feel" without its table, "Screens". */
function taskPath(text) {
  const parts = text.split(/^## /m);
  const look = parts.find((p) => p.startsWith("Look and feel"));
  const screens = parts.find((p) => p.startsWith("Screens"));
  assert.ok(look && screens, "both sections exist");
  const rules = look.split("\n").filter((l) => !l.startsWith("|")).join("\n");
  return `${parts[0]}## ${rules}## ${screens}`;
}

const missing = (text) => REQUIRED.filter((line) => !text.includes(line));
const headings = (text) => [...text.matchAll(/^#{1,3} .+$/gm)].map((m) => m[0]);
const fields = (text) => [...text.matchAll(/^\| ([^|]+?) \| \|$/gm)].map((m) => m[1]);

/** Where each stage's source sits in the text, or -1. */
function stages(text) {
  return {
    layout: text.indexOf("`references/wireframes-layout.md`"),
    detail: text.indexOf("`references/wireframes-detail.md`"),
  };
}

// A realistic prompt and a nearby alternative: resuming an approved screen needs the layout and detail stages kept
// apart and both theme checks; adding a new token (nearby) needs the same token list and the approval rule.
const CASES = [
  { prompt: "Resume the approved Today screen: stage 1 layout is signed off, now apply the stage 2 tokens" },
  { prompt: "Add a warning colour token for the overdue badge on the Today screen" },
];

test("AC-12-3: host copies match and keep every heading, field, stage and both theme checks", () => {
  const [a, b] = TREES.map((tree) => read(tree, DESIGN));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, DESIGN);
    assert.deepEqual(headings(text), HEADINGS, `${tree}: stable headings`);
    assert.deepEqual(fields(text), FIELDS, `${tree}: every Look and feel field`);
    assert.deepEqual(missing(text), [], `${tree}: nothing required is missing`);
    assert.ok(text.includes(API), `${tree}: the API table header`);
  }
});

test("AC-12-3: the task path finds both stage sources together, distinct and in order, smaller than before", () => {
  for (const tree of TREES) {
    const text = read(tree, DESIGN);
    const path = taskPath(text);
    for (const { prompt } of CASES) {
      assert.deepEqual(missing(path), [], `${tree} "${prompt}": the task path keeps everything required`);
      const { layout, detail } = stages(path);
      assert.ok(layout >= 0 && detail > layout, `${tree} "${prompt}": layout comes before detail, as two stages`);
      const intro = path.split(/^## /m)[0];
      assert.ok(intro.includes("wireframes-layout.md") && intro.includes("wireframes-detail.md"), `${tree}: both sources in one place`);
      assert.match(path, /light and in dark/, `${tree} "${prompt}": both theme checks are required`);
    }
    const task = Buffer.byteLength(path, "utf8");
    const file = bytes(tree, DESIGN);
    assert.ok(task < TASK_BEFORE, `${tree}: task path ${task} B < ${TASK_BEFORE} B`);
    assert.ok(file < FILE_BEFORE, `${tree}: whole file ${file} B < ${FILE_BEFORE} B`);
    assert.equal(TASK_BEFORE - task, FILE_BEFORE - file, `${tree}: the whole saving is on the task path`);
  }
});

test("AC-12-3 catches: a shorter path that merges the stages, drops a theme check or a rule, or differing host copies", () => {
  const text = read(TREES[0], DESIGN);
  const cuts = [
    ["merged stages", text.replace("stage 1 layout (`references/wireframes-layout.md`), then stage 2 tokens and detail", "layout, tokens and detail")],
    ["one theme check", text.replace("contrast checked in light and in dark", "contrast checked")],
    ["dropped token rule", text.replace(" Builders use only the stage 2 tokens.", "")],
    ["dropped approval rule", text.replace(" Changes go back through approval.", "")],
    ["dropped state", text.replace("empty, error and loading states", "empty states")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(text), `${name} is shorter`);
    assert.notDeepEqual(missing(taskPath(cut)), [], `${name} is caught`);
  }
  assert.equal(stages(cuts[0][1]).layout, -1, "merged stages lose the layout source");
  const drifted = text.replace("invent nothing", "invent little");
  assert.notEqual(drifted, read(TREES[1], DESIGN), "a differing host copy is caught by the identity check");
});
