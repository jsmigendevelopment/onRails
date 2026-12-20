// #3248 slice 2 (M1): trace a genuinely new screen request through `new`'s feature hand-off.
//
// Route (current instructions): `new/SKILL.md` step 5 sorts the request against the record. Only "Nothing in the record
// covers it" makes it a **feature**, and only the feature hand-off opens references/feature.md. That file sends each
// step to the skill that already does it: the mini grill, then (when it adds or changes screens) both wireframes stages,
// then the `pyramid` cut, then `issues`, then the scheduling choice and the way back to step 6.
//
// Task cost = feature.md + the linked files the reader still opens (grill.md, both wireframes stages, the pyramid guide).
// This slice cuts feature.md only, so the task saves exactly that cut; the linked files are unchanged. feature.md is not
// loaded at startup, so startup bytes are unchanged (`node scripts/lean/context-size.mjs --json` measures that apart).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const FEATURE = "new/references/feature.md";
const ENTRY = "new/SKILL.md";
// feature.md's UTF-8 bytes on aimain before this slice (1f6a2cdf), the same in both trees.
const BYTES_BEFORE = 908;

// What feature.md must keep to act: the heading, every step, every scheduling alternative and the way back.
const REQUIRED = [
  "# A feature: the hand-off",
  "`/new` step 5",
  "nothing in the record covers the pick",
  "Build no new machinery: each step goes to the skill that already does it.",
  "a mini grill (`../../idea/references/grill.md`)",
  "what it does, who it's for, and the decisions people forget, for this feature only",
  "if it adds or changes screens",
  "both wireframes stages",
  "`../../idea/references/wireframes-layout.md`, then `../../idea/references/wireframes-detail.md`",
  "`pyramid` cuts it into thin steps a person can try",
  "`.agents/docs/pyramid/README.md`",
  "`issues` writes one issue per step",
  "**When:** below Full",
  '*"Build it now, in this pass, or next pass?"*',
  "and recommend one",
  "On Full, it goes in `docs/features.md` for the next pass gate, unless the person said now.",
  "Too big for the current pass? Step 5's `docs/features.md` row replaces the cut.",
  "Then go back to `/new` step 6 and report.",
];

// The ordered steps a new-screen feature walks, as each appears in feature.md.
const STEPS = ["a mini grill", "wireframes-layout.md", "wireframes-detail.md", "`pyramid` cuts it", "`issues` writes"];

// Where the reader lands for each kind in `new/SKILL.md` step 5: only a feature opens feature.md.
const SORT = {
  feature: "| Nothing in the record covers it | **feature** | It's new. |",
  handoff: "- **A feature:** open `references/feature.md` now",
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

/** The files feature.md links, as kit paths: `../` paths beside it, and the repo-rooted pyramid guide. */
function linked(text) {
  const rel = [...text.matchAll(/`(\.\.\/[^`\s]+\.md)`/g)].map((m) => posix.join(dirname(FEATURE), m[1]));
  const rooted = [...text.matchAll(/`(\.agents\/docs\/[^`\s]+\.md)`/g)].map((m) => m[1]);
  return { rel, rooted };
}

/** The files a reader opens for one request: feature.md and its links, with the wireframes only for screens. */
function route(tree, { screens }) {
  const { rel, rooted } = linked(read(tree, FEATURE));
  const kit = rel.filter((f) => screens || !f.includes("wireframes-"));
  return { kit: [FEATURE, ...kit], repo: rooted };
}

const cost = (tree, r) =>
  r.kit.reduce((t, f) => t + bytes(tree, f), 0) + r.repo.reduce((t, f) => t + Buffer.byteLength(readFileSync(join(REPO, f), "utf8")), 0);

/** The first index of each step in text, so order can be compared; -1 when a step is gone. */
const order = (text) => STEPS.map((s) => text.indexOf(s));

// A realistic prompt (a new screen) and a nearby alternative (a new feature with no screen).
const CASES = [
  { prompt: "Add a page where I can export my invoices as CSV", screens: true },
  { prompt: "Email me a weekly summary of my invoices", screens: false },
];

test("AC-12-2: both host copies are identical and keep every step, link, scheduling choice and the way back", () => {
  const [a, b] = TREES.map((tree) => read(tree, FEATURE));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, FEATURE);
    assert.deepEqual(missing(text), [], `${tree}: nothing required is missing`);
    const { rel, rooted } = linked(text);
    for (const f of rel) assert.ok(existsSync(join(REPO, tree, f)), `${tree}: ${f} exists`);
    for (const f of rooted) assert.ok(existsSync(join(REPO, f)), `${f} exists`);
    // Only "nothing in the record covers it" sends the reader here, from the feature hand-off.
    const entry = read(tree, ENTRY);
    for (const line of Object.values(SORT)) assert.ok(entry.includes(line), `${tree}: ${ENTRY} keeps "${line}"`);
  }
});

test("AC-12-2: WHEN the record has no matching feature THEN both wireframe stages precede slicing and the scheduling choices stay", () => {
  for (const tree of TREES) {
    const text = read(tree, FEATURE);
    const at = order(text);
    assert.ok(at.every((i) => i >= 0), `${tree}: every step is present`);
    assert.deepEqual([...at].sort((x, y) => x - y), at, `${tree}: grill, layout, detail, pyramid, issues in that order`);
    assert.ok(text.indexOf("**When:**") > at[4], `${tree}: the scheduling choice comes after the issues are written`);
    for (const { prompt, screens } of CASES) {
      const r = route(tree, { screens });
      const wire = r.kit.filter((f) => f.includes("wireframes-"));
      assert.equal(wire.length, screens ? 2 : 0, `${tree} "${prompt}": ${screens ? "both" : "no"} wireframes stages`);
      assert.ok(r.kit.includes("idea/references/grill.md"), `${tree} "${prompt}": the mini grill is read`);
      assert.deepEqual(r.repo, [".agents/docs/pyramid/README.md"], `${tree} "${prompt}": the pyramid guide is read`);
      const after = cost(tree, r);
      const before = after + (BYTES_BEFORE - bytes(tree, FEATURE));
      assert.ok(after < before, `${tree} "${prompt}": task ${after} B < ${before} B before (feature.md ${bytes(tree, FEATURE)} B < ${BYTES_BEFORE} B)`);
    }
  }
});

test("AC-12-2 catches: a shorter path that drops a choice or instruction, reorders slicing, or differing host copies", () => {
  const text = read(TREES[0], FEATURE);
  const cuts = [
    ["a dropped detail stage", text.replace(", then `../../idea/references/wireframes-detail.md`", "")],
    ["a dropped next-pass choice", text.replace(", in this pass, or next pass?", "?")],
    ["a dropped Full rule", text.replace(" On Full, it goes in `docs/features.md` for the next pass gate, unless the person said now.", "")],
    ["a dropped too-big path", text.replace(" Too big for the current pass? Step 5's `docs/features.md` row replaces the cut.", "")],
    ["a dropped recommendation", text.replace(" and recommend one", "")],
    ["a dropped way back", text.replace("\nThen go back to `/new` step 6 and report.\n", "\n")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(text), `${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `${name} is caught`);
  }
  // Slicing before the wireframes: the pyramid step moved above the layout stage.
  const lines = text.split("\n");
  const pyr = lines.findIndex((l) => l.includes("`pyramid` cuts it"));
  const wf = lines.findIndex((l) => l.includes("wireframes-layout.md"));
  const swapped = [...lines];
  [swapped[pyr], swapped[wf]] = [swapped[wf], swapped[pyr]];
  const at = order(swapped.join("\n"));
  assert.notDeepEqual([...at].sort((x, y) => x - y), at, "slicing before the wireframes is caught");
  const drifted = text.replace("thin steps", "small steps");
  assert.notEqual(drifted, read(TREES[1], FEATURE), "a differing host copy is caught by the identity check");
});
