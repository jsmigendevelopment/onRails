// #3248 slice 1 (M1): trace a request that changes an existing decision through `new`'s change hand-off.
//
// Route (current instructions): `new/SKILL.md` step 3 sorts the request against the record. "The app does what the
// record says, and the person wants it different" makes it a **change**, and only the change hand-off opens
// references/change.md. That file sends each step to what already does it: the short grill, the replacement decision
// record, the issue citing both decisions, the too-big path and the way back to step 6.
//
// Task cost = change.md + the linked file the reader still opens (grill.md). This slice cuts change.md only, so the task
// saves exactly that cut; grill.md is unchanged. change.md is not loaded at startup, so startup bytes are unchanged
// (`node scripts/lean/context-size.mjs --json` measures that apart).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const CHANGE = "new/references/change.md";
const ENTRY = "new/SKILL.md";
// change.md's UTF-8 bytes on aimain before this slice (ce1270f5), the same in both trees.
const BYTES_BEFORE = 706;

// What change.md must keep to act: the heading, the limited grill, the replacement record, both citations,
// the oversized-change path and the way back. The record and citation lines stay word for word, as
// lean-new.test.mjs (AC-12181925-1) checks them in the installed copy.
const REQUIRED = [
  "# A change: the hand-off",
  "`/new` step 5 sends a change here.",
  "Build no new machinery",
  "a short grill (`../../idea/references/grill.md`)",
  "only the topic it touches, three questions at most",
  "2. write a new decision file, `docs/decisions/<issue>-<n>.md`",
  "whose **Decision** line says `Replaces decision <id>` and names the old one",
  "Its originator is **person**, with their words as the source.",
  "Leave the old decision as it is",
  "`issues` writes the issue, and cites both decisions: the new one and the one it replaces",
  "Too big for the current pass? Step 5's `docs/features.md` row replaces the cut.",
  "Then go back to `/new` step 6 and report.",
];

// The ordered steps a change walks, as each appears in change.md.
const STEPS = ["1. a short grill", "2. write a new decision file", "`issues` writes the issue", "Too big for the current pass?", "go back to `/new` step 6"];

// Where the reader lands in `new/SKILL.md`: a change opens change.md; a request too big for the pass gets a
// docs/features.md row whatever its kind (step 5), which change.md's too-big line points back to.
const SORT = {
  change: "| The app does what the record says, and the person wants it different | **change** |",
  handoff: "- **A change:** open `references/change.md` now",
  tooBig: "- **Too big for the current pass** (a new area of the app, a new outside service, or a data migration), whatever its kind: don't cut it now. Add a `docs/features.md` row",
};

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

const missing = (text) => REQUIRED.filter((line) => !text.includes(line));

/** The kit files change.md links (`../` paths beside it). */
const linked = (text) => [...text.matchAll(/`(\.\.\/[^`\s]+\.md)`/g)].map((m) => posix.join(dirname(CHANGE), m[1]));

/** The files a reader opens for one change request: change.md and the grill. Too big? The row is step 5's, already read. */
const route = (tree) => [CHANGE, ...linked(read(tree, CHANGE))];

const cost = (tree, files) => files.reduce((t, f) => t + bytes(tree, f), 0);

/** The first index of each step in text, so order can be compared; -1 when a step is gone. */
const order = (text) => STEPS.map((s) => text.indexOf(s));

// A realistic prompt (contradicts an earlier decision) and a nearby alternative (same, but too big for the pass).
const CASES = [
  { prompt: "Move the navigation from the sidebar to a top bar", tooBig: false },
  { prompt: "Switch the invoices from local storage to a hosted database", tooBig: true },
];

test("AC-12-1: both host copies are identical and keep the grill, the replacement record, both citations and the way back", () => {
  const [a, b] = TREES.map((tree) => read(tree, CHANGE));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, CHANGE);
    assert.deepEqual(missing(text), [], `${tree}: nothing required is missing`);
    for (const f of linked(text)) assert.ok(existsSync(join(REPO, tree, f)), `${tree}: ${f} exists`);
    const entry = read(tree, ENTRY);
    for (const line of Object.values(SORT)) assert.ok(entry.includes(line), `${tree}: ${ENTRY} keeps "${line}"`);
  }
});

test("AC-12-1: WHEN the request contradicts an earlier decision THEN the grill, record, citations and too-big path stay reachable", () => {
  for (const tree of TREES) {
    const text = read(tree, CHANGE);
    const at = order(text);
    assert.ok(at.every((i) => i >= 0), `${tree}: every step is present`);
    assert.deepEqual([...at].sort((x, y) => x - y), at, `${tree}: grill, record, issue, too-big, way back in that order`);
    const entry = read(tree, ENTRY);
    for (const { prompt, tooBig } of CASES) {
      const files = route(tree);
      assert.deepEqual(files, [CHANGE, "idea/references/grill.md"], `${tree} "${prompt}": change.md, then the grill`);
      // Too big: change.md's line sends the reader to step 5's row, which the entry file still holds.
      if (tooBig) assert.ok(entry.includes(SORT.tooBig) && text.includes("Step 5's `docs/features.md` row"), `${tree} "${prompt}": too-big path reachable`);
      const after = cost(tree, files);
      const before = after + (BYTES_BEFORE - bytes(tree, CHANGE));
      assert.ok(after < before, `${tree} "${prompt}": task ${after} B < ${before} B before (change.md ${bytes(tree, CHANGE)} B < ${BYTES_BEFORE} B)`);
    }
  }
});

test("AC-12-1 catches: a shorter path that drops a choice or instruction, or differing host copies", () => {
  const text = read(TREES[0], CHANGE);
  const cuts = [
    ["a dropped question limit", text.replace(", three questions at most", "")],
    ["a dropped Replaces line", text.replace(" whose **Decision** line says `Replaces decision <id>` and names the old one", "")],
    ["a dropped originator", text.replace(" Its originator is **person**, with their words as the source.", "")],
    ["an edited old decision", text.replace(" Leave the old decision as it is;", ";")],
    ["a single citation", text.replace(" both decisions: the new one and the one it replaces", " the new decision")],
    ["a dropped too-big path", text.replace("\nToo big for the current pass? Step 5's `docs/features.md` row replaces the cut.\n", "\n")],
    ["a dropped way back", text.replace("\nThen go back to `/new` step 6 and report.\n", "\n")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(text), `${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `${name} is caught`);
  }
  const drifted = text.replace("three questions", "five questions");
  assert.notEqual(drifted, read(TREES[1], CHANGE), "a differing host copy is caught by the identity check");
});
