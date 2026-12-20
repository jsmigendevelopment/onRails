// #3246 slice 3 (M1): recover the minimum demo from `docs/mvp.md` without rereading the plan.
//
// Task: a returning planner reopens `kickoff/mvp.md` (written from `idea`'s templates/mvp.md) and needs the core, the
// slices with their passes, the must-have IDs and what stays out, then hands the IDs to `docs/pyramid.md`. The task
// reads the template alone: nothing in it links to a step the reader must open. Task cost = the template's bytes.
//
// The cut: shorter wording for the core prompt, and "docs/pyramid.md maps every one to a step, a pass or an approved
// deferral" becomes "each with a stable ID for docs/pyramid.md". The mapping rule itself stays where the pyramid planner
// reads it: pyramid.md's "Must-haves" section, enforced by pyramid's check-plan.mjs. This test feeds IDs recovered from
// a filled template into that checker. The template is not loaded at startup, so startup bytes are unchanged
// (`node scripts/lean/context-size.mjs --json` measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkPlan } from "../../.agents/skills/pyramid/scripts/check-plan.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const MVP = "idea/templates/mvp.md";
const PYRAMID = "idea/templates/pyramid.md";
// The template's UTF-8 bytes on aimain before this slice (1f6a2cdf), the same in both trees.
const BYTES_BEFORE = 663;

// Stable headings, in order: later steps and people find sections by these.
const HEADINGS = ["# MVP", "## The core", "## Why this is the core", "## The slices the MVP needs", "## Done when", "## Not in the MVP"];

// What the template must keep inline to recover the demo: every choice, rule and stop.
const INLINE = [
  "> One sentence",
  "stand out",
  "Only what the core can't work without, plus the floor.",
  "Test each: does the core work without it?",
  "Core: 3 passes.",
  "Supports and insisted musts: 1 or 2.",
  "| Slice | Role | Passes planned |",
  "|  | core | 3 |",
  "|  | support | 1 |",
  "Must-haves the person can do end to end on the test site",
  "stable ID for `docs/pyramid.md`",
  "Done is not launch.",
  "- M1: ",
  "- M2: ",
  "Each gets its own pyramid of 1 to 2 passes after the MVP.",
];

// What the template may leave to pyramid.md, which the pyramid planner reads for the Must-haves table.
const IN_PYRAMID = [
  "## Must-haves",
  "Every approved must-have in `docs/mvp.md`, with its ID.",
  "Covered by: a step number, a pass (`pass 2`), or `deferred · decision <id>`",
  "| ID | Must-have | Covered by |",
  "Role: core, support, or insisted (a non-core must the person kept; pass 1 or 2 only)",
];

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");
const missing = (text) => [...HEADINGS.map((h) => `${h}\n`), ...INLINE].filter((s) => !text.includes(s));

/** Fills the template the way a planner would: named slices into the table rows, must-haves after their IDs. */
function fill(template, { slices, musts, out }) {
  let text = template;
  const rows = [...template.matchAll(/^\|  \| (\w+) \| (\d) \|$/gm)];
  assert.ok(rows.length >= 2, "the template offers a core and a support row");
  const lines = slices.map((s) => `| ${s.name} | ${s.role} | ${s.passes} |`).join("\n");
  text = text.replace(rows.map((r) => r[0]).join("\n"), lines);
  const ids = [...template.matchAll(/^- (M\d+): $/gm)].map((m) => m[0]);
  text = text.replace(ids.join("\n"), musts.map((m) => `- ${m.id}: ${m.text}`).join("\n"));
  return text.replace(/^- $/m, out.map((o) => `- ${o}`).join("\n"));
}

/** What a returning planner recovers from a filled mvp.md, reading nothing else. */
function recover(text) {
  const section = (h) => text.split(`\n${h}\n`)[1]?.split(/\n## /)[0] ?? "";
  return {
    core: section("## The core").match(/^> (.+)$/m)?.[1],
    slices: [...section("## The slices the MVP needs").matchAll(/^\| (?!Slice \|)(?!---)([^|]+?) \| (\w+) \| (\d) \|$/gm)]
      .map((m) => ({ name: m[1], role: m[2], passes: Number(m[3]) })),
    musts: [...section("## Done when").matchAll(/^- (M\d+): (.+)$/gm)].map((m) => ({ id: m[1], text: m[2] })),
    out: [...section("## Not in the MVP").matchAll(/^- (.+)$/gm)].map((m) => m[1]),
  };
}

/** A pyramid plan built only from what was recovered: slices from the table, must-haves by ID, one step per slice. */
function pyramidFrom({ slices, musts }, cover) {
  const steps = slices.map((s, n) => `| ${n + 2} | ${s.name} first | ${s.name} | Open the test site and use ${s.name}: it works | 3 | about 200 lines | 1 |`);
  return [
    "## Slices", "", "| Slice | Role | What a person can do after pass 1 | Journey check |", "|---|---|---|---|",
    ...slices.map((s) => `| ${s.name} | ${s.role} | use it | ${s.name} journey |`), "",
    "## Must-haves", "", "| ID | Must-have | Covered by |", "|---|---|---|",
    ...musts.map((m, n) => `| ${m.id} | ${m.text} | ${cover(m, n)} |`), "",
    "## Outline: every pass", "", "| Pass | Milestone | Slices | What \"better\" means, per slice | Outcome | Status |", "|---|---|---|---|---|---|",
    "| 1 Works | | slice 0, then every MVP slice | thin | | building |",
    "| 2 Real | | core + supports | deep | | outline |",
    "| 3 Ready | | core, then the whole app | polished | | outline |", "",
    "## Current pass: steps", "", "| # | Step | Slice | Try it | Size | Lines | After |", "|---|---|---|---|---|---|---|",
    "| 1 | The skeleton | slice 0 | Open the test URL: the starter page shows | 3 | about 200 lines | |",
    ...steps, "",
  ].join("\n");
}

// A realistic prompt (one core slice, one supporting slice) and a nearby alternative (an insisted must kept beside
// them, and one must-have the owner deferred), each as the planner would fill the template.
const CASES = [
  {
    prompt: "Plant swaps: a live board of plants near you, and you sign in to post",
    plan: {
      slices: [{ name: "Live swap board", role: "core", passes: 3 }, { name: "Sign-in", role: "support", passes: 1 }],
      musts: [{ id: "M1", text: "post a plant and see it on the board" }, { id: "M2", text: "sign in with email" }],
      out: ["chat between swappers"],
    },
    cover: (m, n) => String(n + 2),
  },
  {
    prompt: "Same app, but the owner insists on CSV export and defers email sign-in",
    plan: {
      slices: [
        { name: "Live swap board", role: "core", passes: 3 },
        { name: "Sign-in", role: "support", passes: 1 },
        { name: "CSV export", role: "insisted", passes: 2 },
      ],
      musts: [{ id: "M1", text: "post a plant and see it on the board" }, { id: "M2", text: "export the board as CSV" }, { id: "M3", text: "sign in with email" }],
      out: ["chat between swappers", "ratings"],
    },
    cover: (m, n) => (m.id === "M3" ? "deferred · decision 3246-1" : n === 0 ? "2" : "pass 2"),
  },
];

test("AC-12-3: both host copies are identical and keep every heading, choice, pass count and ID", () => {
  const [a, b] = TREES.map((tree) => read(tree, MVP));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, MVP);
    assert.deepEqual(missing(text), [], `${tree}: nothing required is missing`);
    assert.deepEqual([...text.matchAll(/^#+ .+$/gm)].map((m) => m[0]), HEADINGS, `${tree}: stable headings, in order`);
    const pyramid = read(tree, PYRAMID);
    for (const line of IN_PYRAMID) assert.ok(pyramid.includes(line), `${tree}: pyramid.md keeps "${line}"`);
  }
});

test("AC-12-3: one core slice with one supporting slice, and the nearby alternative, recover whole and feed the pyramid", () => {
  for (const tree of TREES) {
    const template = read(tree, MVP);
    for (const { prompt, plan, cover } of CASES) {
      const got = recover(fill(template, plan));
      assert.equal(got.core, "One sentence: the one thing that makes this app stand out.", `${tree} "${prompt}": the core prompt`);
      assert.deepEqual(got.slices, plan.slices, `${tree} "${prompt}": every slice with its role and passes`);
      assert.deepEqual(got.out, plan.out, `${tree} "${prompt}": what stays out of the MVP`);
      assert.deepEqual(got.musts, plan.musts, `${tree} "${prompt}": every must-have keeps its ID`);
      const core = got.slices.filter((s) => s.role === "core");
      assert.deepEqual(core.map((s) => s.passes), [3], `${tree} "${prompt}": one core, 3 passes`);
      for (const s of got.slices.filter((x) => x.role !== "core")) assert.ok(s.passes >= 1 && s.passes <= 2, `${tree} "${prompt}": ${s.name} gets 1 or 2`);

      const { errors, stats } = checkPlan(pyramidFrom(got, cover));
      assert.deepEqual(errors, [], `${tree} "${prompt}": the pyramid accepts the recovered IDs`);
      assert.equal(stats.mustHaves.total, plan.musts.length, `${tree} "${prompt}": every must-have reaches the pyramid`);
      assert.deepEqual(stats.mustHaves.uncovered, [], `${tree} "${prompt}": none left uncovered`);
    }
    // The deferred must-have counts as an approved deferral, not as covered work.
    const alt = checkPlan(pyramidFrom(recover(fill(template, CASES[1].plan)), CASES[1].cover));
    assert.deepEqual(alt.stats.mustHaves.deferred, ["M3"], `${tree}: the owner's deferral is kept`);
    // An ID the pyramid can't map is still caught, so the IDs stay load-bearing.
    const lost = checkPlan(pyramidFrom(recover(fill(template, CASES[0].plan)), () => "9"));
    assert.ok(lost.errors.some((e) => e.includes("M1")), `${tree}: an unmapped ID is an error`);
  }
});

test("AC-12-3: the task reads only the template, now smaller than before", () => {
  for (const tree of TREES) {
    const after = bytes(tree, MVP);
    assert.ok(after < BYTES_BEFORE, `${tree}: mvp.md ${after} B < ${BYTES_BEFORE} B`);
    const links = [...read(tree, MVP).matchAll(/`([^`]+\.md)`/g)].map((m) => m[1]);
    assert.deepEqual(links, ["docs/pyramid.md"], `${tree}: the only file named is where the IDs go, not a step to read`);
  }
});

test("AC-12-3 catches: a shorter template that drops a choice, a pass count, an ID or a stop, or differing host copies", () => {
  const text = read(TREES[0], MVP);
  const cuts = [
    ["a dropped support row", text.replace("|  | support | 1 |\n", "")],
    ["a dropped core pass count", text.replace(" Core: 3 passes.", "")],
    ["a dropped insisted-must rule", text.replace(" Supports and insisted musts: 1 or 2.", "")],
    ["a dropped core test", text.replace(" Test each: does the core work without it?", "")],
    ["a dropped ID line", text.replace("- M2: \n", "")],
    ["a dropped pyramid hand-off", text.replace(", each with a stable ID for `docs/pyramid.md`", "")],
    ["a dropped launch stop", text.replace(" Done is not launch.", "")],
    ["a dropped later pyramid", text.replace("Each gets its own pyramid of 1 to 2 passes after the MVP.\n", "")],
    ["a renamed heading", text.replace("## Not in the MVP", "## Later")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(text), `${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `${name} is caught`);
  }
  const drifted = text.replace("stand out", "shine");
  assert.notEqual(drifted, read(TREES[1], MVP), "a differing host copy is caught by the identity check");
});
