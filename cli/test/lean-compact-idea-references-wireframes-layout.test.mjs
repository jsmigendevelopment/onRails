// #3247 slice 4 (M1): separate the first layout pass from visual detail.
//
// Route (current instructions): `idea`'s references/grill.md starts wireframes stage 1 at the end of the main-flow
// topic and sends the job to references/wireframes-layout.md. That file is the whole stage-1 path: the stage table,
// "Screen by screen", "The prototype" and "Stage 1: layout". Stage 2 (wireframes-detail.md) is not read until the
// look-and-feel topic is answered, and it reads the shared sections of wireframes-layout.md too.
//
// The compact version drops "Both stages run in the background while the grill goes on.": both callers that start a
// stage already say it (grill.md and idea's SKILL.md, checked below), so the stage file never needed it to act.
// The rest is wording only: every rule, heading, stage row, done-when check and the hand-off to stage 2 stays.
//
// Task cost = wireframes-layout.md alone (a screen with layout approval pending); the nearby alternative, resuming
// stage 2, costs wireframes-detail.md plus wireframes-layout.md. Neither file is loaded at startup, so startup bytes
// are unchanged (`node scripts/lean/context-size.mjs --json` measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const LAYOUT = "idea/references/wireframes-layout.md";
const DETAIL = "idea/references/wireframes-detail.md";
// wireframes-layout.md's UTF-8 bytes on aimain before this slice (1f6a2cdf), the same in both trees.
const BYTES_BEFORE = 2613;

// The stable headings, in order: wireframes-detail.md names three of them as shared.
const HEADINGS = ["# Wireframes, stage 1: layout", "## Screen by screen", "## The prototype", "## Stage 1: layout"];

// Both stage rows exactly: stage 1's start and look, and the point where stage 2 starts with its tier rule.
const STAGE_ROWS = [
  "| **1. Layout** | the grill's main-flow topic ends | Everyday · medium | every main-flow screen: structure and content, grey boxes, no theme |",
  "| **2. Detailed UI and UX** | the look-and-feel topic is answered | Strongest · high. Below Full, ask first unless the profile says not to. On Full automation, use the current model. | the agreed layout as the full design: tokens, states, spacing, motion, interactions, light and dark |",
];

// What a stage-1 screen goes through, every state and choice a reader needs to act while approval is pending.
const SCREEN_STATES = [
  ["seen before planning", "The person sees every screen before anything is planned."],
  ["drafted outside the repo", "Before the repo exists, write to `kickoff/`, not `docs/`. `/idea`'s naming step moves it."],
  ["one at a time", "draw one screen at a time"],
  ["shown", "open the prototype at its `#id` in a browser, or give its full path"],
  ["asked", "*\"What would you change?\"*"],
  ["asked on Full", "(on Full: *\"Tell me any time\"*, no wait)"],
  ["answer folded in", "Start the next screen at once; fold the answer into its screen meanwhile."],
  ["held for auto grill", "auto grill holds screens for the review (`grill-auto.md`, next to this file), on Full too"],
  ["linked", "Each screen is a section with an `id`."],
  ["self-contained", "**Done when** `grep -nE '(src|href)=\"(https?:)?//' docs/wireframes/index.html` finds nothing."],
  ["sketched", "an ASCII sketch under \"Screens\" in `design.md` (what's on it, what each action does)"],
  ["grey-boxed", "a grey-box section in the prototype. System font, greys only."],
  ["changed by the grill", "A new `must` feature or a floor item (sign-in, delete my data) adds or changes a screen."],
  ["dropped by the MVP cut", "The MVP cut drops screens the MVP doesn't need. Say what changed."],
  ["done", "**Done when** every screen the MVP needs is sketched and in the prototype, and the person has seen each one. On Full: and the review's FYI links them."],
  ["handed to stage 2", "Approval and the rules for changed and new screens are in `wireframes-detail.md`."],
];

// Other lines the stage-1 path keeps verbatim.
const INLINE = [
  "stage 2 is `wireframes-detail.md`, next to it.",
  "One file, `docs/wireframes/index.html`. Stage 1 starts it; stage 2 details it.",
  "A drawing, not app code: builders aim at it and build with the UI kit.",
  "Fake but realistic content.",
  "1. **Read** `vision.md` and the grill log's main flow.",
  "2. **List the screens** of the main flow, in order, named the way the person would.",
];

// The one sentence dropped, and where its rule still lives.
const DROPPED = "Both stages run in the background while the grill goes on.";
const CALLERS = [
  ["idea/references/grill.md", "**Then start two jobs in the background** and keep grilling"],
  ["idea/references/grill.md", "Then start wireframes stage 2 (`idea`'s `references/wireframes-detail.md`) in the background"],
  ["idea/SKILL.md", "No way to run them in the background? Draw stage 1 after the grill and stage 2 after step 5."],
];

// Stage-2 detail that must not leak into the first pass.
const STAGE_2_ONLY = ["Theme tokens", "**Empty:**", "**Loading:**", "Wireframes approved: <date>, <hash>"];

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(read(tree, rel), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

/** Everything a stage-1 text is missing for the task. */
function missing(text) {
  const need = [...HEADINGS, ...STAGE_ROWS, ...SCREEN_STATES.map(([, line]) => line), ...INLINE];
  const gone = need.filter((line) => !text.includes(line));
  const order = HEADINGS.map((h) => text.indexOf(`${h}\n`));
  if (order.some((at, i) => at < 0 || (i > 0 && at <= order[i - 1]))) gone.push("headings in order");
  return gone;
}

// A realistic prompt and a nearby alternative: same screen, one stage apart.
const CASES = [
  { prompt: "Main flow is done; sketch the sign-up and today screens while I answer look and feel", files: [LAYOUT] },
  { prompt: "Look and feel is answered; detail the approved today screen in dark mode", files: [DETAIL, LAYOUT] },
];

test("AC-12-4: both host copies are identical and the stage-1 path keeps every screen state and the stage-2 start", () => {
  const [a, b] = TREES.map((tree) => read(tree, LAYOUT));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, LAYOUT);
    assert.deepEqual(missing(text), [], `${tree}: nothing required is missing`);
    for (const line of STAGE_2_ONLY) assert.ok(!text.includes(line), `${tree}: stage-2 detail "${line}" stays in ${DETAIL}`);
    assert.ok(!text.includes(DROPPED), `${tree}: the caller-owned background line is gone`);
    for (const [file, line] of CALLERS) assert.ok(read(tree, file).includes(line), `${tree}: ${file} keeps "${line}"`);
    const detail = read(tree, DETAIL);
    assert.ok(detail.includes('The stage table, "Screen by screen" and "The prototype" in `wireframes-layout.md`'), `${tree}: stage 2 still names the shared sections`);
    assert.match(detail, /^## Stage 2: detailed UI and UX$/m, `${tree}: stage 2 keeps its heading`);
  }
});

test("AC-12-4: the first layout pass and the stage-2 resume both read fewer bytes than before", () => {
  for (const tree of TREES) {
    const after = bytes(tree, LAYOUT);
    assert.ok(after < BYTES_BEFORE, `${tree}: ${LAYOUT} ${after} B < ${BYTES_BEFORE} B`);
    for (const { prompt, files } of CASES) {
      const now = files.reduce((t, f) => t + bytes(tree, f), 0);
      const before = files.reduce((t, f) => t + (f === LAYOUT ? BYTES_BEFORE : bytes(tree, f)), 0);
      assert.equal(before - now, BYTES_BEFORE - after, `${tree} "${prompt}": saves exactly the stage-1 cut`);
      assert.ok(now < before, `${tree} "${prompt}": ${now} B < ${before} B`);
    }
    assert.ok(!CASES[0].files.includes(DETAIL), `${tree}: the first pass never loads stage 2`);
  }
});

test("AC-12-4 catches: a shorter path that drops a screen state, a stage row or the hand-off, or differing host copies", () => {
  const text = read(TREES[0], LAYOUT);
  const cuts = [
    ["a dropped Full prompt", text.replace(' (on Full: *"Tell me any time"*, no wait)', "")],
    ["a dropped auto-grill hold", text.replace(/\nException: auto grill[^\n]*\n/, "\n")],
    ["a dropped MVP cut", text.replace(" The MVP cut drops screens the MVP doesn't need.", "")],
    ["a dropped stage-2 row", text.replace(`${STAGE_ROWS[1]}\n`, "")],
    ["a dropped hand-off", text.replace("\nApproval and the rules for changed and new screens are in `wireframes-detail.md`.\n", "\n")],
    ["a dropped shared heading", text.replace("## Screen by screen\n", "")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(text), `${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `${name} is caught`);
  }
  const drifted = text.replace("greys only", "grey only");
  assert.notEqual(drifted, read(TREES[1], LAYOUT), "a differing host copy is caught by the identity check");
});
