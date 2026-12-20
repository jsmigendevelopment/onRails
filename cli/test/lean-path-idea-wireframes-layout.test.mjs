// #3200 slice 4 (M1): two saved routes through `idea`'s wireframes, replayed with the existing reader
// scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not measured sessions; no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain), at the Recommended level. Each log
// is the wireframes job's own reads: the grill starts each stage in a background sub-agent (the entry's live-thread rule),
// briefed with /idea's step 2, and a sub-agent with a brief from another thread works from the idea entry ("Your brief
// came from another thread? ... do it yourself").
// - first.txt, the first layout needs review: wireframes stage 1, started when the grill's main-flow topic ends.
//   1. idea/SKILL.md: the entry.
//   2. idea/references/wireframes-layout.md: selected by step 2, "the grill starts ... wireframes stage 1, the layout
//      (`references/wireframes-layout.md`)", and the References row "wireframes stage 1, the layout (step 2)". Its
//      "Screen by screen" shows each screen and asks "What would you change?", and stage 1 is done when "the person has
//      seen each one". Approval is a stage-2 step ("Approval is once, for the full stage-2 set"), so wireframes-detail.md
//      is not read here.
// - second.txt, the layout has already been approved: the person agreed the stage-1 layout and the look-and-feel topic
//   is answered, so wireframes stage 2 starts.
//   1. idea/SKILL.md: the same entry.
//   2. idea/references/wireframes-detail.md: selected by step 2, "Once look and feel is answered, it starts stage 2, the
//      detailed UI and UX (`references/wireframes-detail.md`)", and its References row. It "details the agreed layout".
//   3. idea/references/wireframes-layout.md: a required intermediate read, selected by wireframes-detail.md itself:
//      "'Screen by screen' and 'The prototype' in `wireframes-layout.md`, next to this file, hold here too; its stage
//      table sets the tier when stage 2 starts."
// Shared cost: idea/SKILL.md and wireframes-layout.md, one read each on both routes. The routes differ by exactly
// wireframes-detail.md: visual detail costs one more reference, and the layout reference is paid on both.
// The other pointers are not kit reads: vision.md, the grill log, features.md, mvp.md, design.md, decisions.md and the
// prototype are project files, and `git hash-object` is a command. The stage-2 tier question ("Below Full, ask first
// unless the profile says not to") is asked by the main thread before the job starts, so `routing` is not in either log.
// Both trees hold the same `idea` files and the logs use paths the reader matches in either tree, so the data is
// reusable with either revision of the kit: the expected bytes come from the files on disk, not constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/idea-wireframes-layout");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "idea/SKILL.md";
const LAYOUT = "idea/references/wireframes-layout.md";
const DETAIL = "idea/references/wireframes-detail.md";
const ROUTES = { first: [ENTRY, LAYOUT], second: [ENTRY, DETAIL, LAYOUT] };

/** Independent size: UTF-8 bytes of the file's text, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

function replay(tree, log) {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The reader's row for `idea` on a route that reads `files`, each once. */
function expected(tree, files) {
  const refs = files.filter((f) => f !== ENTRY);
  const entry = bytes(tree, ENTRY);
  return {
    entryReads: 1,
    entryBytes: entry,
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, f) => t + bytes(tree, f), 0),
    unresolved: 0,
    loadWeighted: files.length * entry,
  };
}

/** The kit files a saved log reads, in order, as "<skill>/<file>". */
function readsIn(log) {
  return readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => {
    const m = /^\$ cat \.agents\/skills\/(.+)$/.exec(line);
    assert.ok(m, `every line is a plain read of a public kit file: ${line}`);
    return m[1];
  });
}

const section = (text, heading, level = "##") => {
  const start = text.indexOf(`${level} ${heading}`);
  assert.notEqual(start, -1, `has "${heading}"`);
  const end = text.indexOf(`\n${level} `, start + level.length + 1);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-12-4: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const layout = readFileSync(join(REPO, tree, LAYOUT), "utf8");
    const detail = readFileSync(join(REPO, tree, DETAIL), "utf8");
    const steps = section(entry, "Steps");
    // The job runs in a background sub-agent that works from the idea entry.
    assert.match(entry, /Hand each long step to a background sub-agent and answer the person at once: the scan and the wireframes \(step 2\)/, `${tree}: the wireframes run in a sub-agent`);
    assert.match(entry, /\*\*Your brief came from another thread\?\*\* Never hand your own job down again: do it yourself/, `${tree}: the sub-agent works from the entry`);
    // Step 2 selects stage 1 at the main-flow topic and stage 2 once look and feel is answered.
    assert.match(steps, /At the end of the main-flow topic, the grill starts the competitor scan[^\n]*and wireframes stage 1, the layout \(`references\/wireframes-layout\.md`\)\. Once look and feel is answered, it starts stage 2, the detailed UI and UX \(`references\/wireframes-detail\.md`\)\./, `${tree}: step 2 selects each stage's reference`);
    assert.match(entry, /\| `references\/wireframes-layout\.md` \| wireframes stage 1, the layout \(step 2\)/, `${tree}: the layout row`);
    assert.match(entry, /\| `references\/wireframes-detail\.md` \| wireframes stage 2, the detailed UI and UX, and its approval/, `${tree}: the detail row`);
    // first.txt: stage 1 is reviewed screen by screen inside wireframes-layout.md; approval is stage 2's.
    assert.match(section(layout, "Screen by screen"), /ask \*"What would you change\?"\*/, `${tree}: stage 1 asks for review in layout.md`);
    assert.match(section(layout, "Stage 1: layout"), /\*\*Done when\*\* every screen the MVP needs is sketched and in the prototype, and the person has seen each one\./, `${tree}: stage 1 ends once seen`);
    assert.match(section(detail, "Rules"), /\*\*Approval is once, for the full stage-2 set\.\*\* Per-screen comments are feedback, not approval\./, `${tree}: stage 1 needs no approval read`);
    // second.txt: stage 2 details the agreed layout and sends the job back to layout.md for the shared sections.
    assert.match(detail, /^Stage 2 details the agreed layout and gets it approved\. "Screen by screen" and "The prototype" in `wireframes-layout\.md`, next to this file, hold here too; its stage table sets the tier when stage 2 starts\./m, `${tree}: detail.md requires layout.md`);
    assert.match(layout, /\| \*\*2\. Detailed UI and UX\*\* \| the look-and-feel topic is answered \| Strongest · high\. Below Full, ask first unless the profile says not to\./, `${tree}: the tier table is in layout.md`);
    // Neither reference names another kit file to open.
    for (const text of [layout, detail]) assert.doesNotMatch(text, /\.\.\/[a-z-]+\/(SKILL\.md|references\/)/, `${tree}: no other skill file is required`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-12-4: each saved route, replayed separately per skill tree, accounts for its entry and reference reads with zero unresolved paths", () => {
  for (const tree of TREES) {
    const totals = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.idea, expected(tree, files), `${tree} ${name}: idea`);
      for (const [skill, row] of Object.entries(r.skills)) {
        if (skill !== "idea") assert.equal(row.entryReads + row.referenceReads + row.unresolved, 0, `${tree} ${name}: ${skill} is not read`);
      }
      assert.equal(r.totals.unresolved, 0, `${tree} ${name}: zero unresolved paths`);
      assert.equal(r.totals.entryBytes + r.totals.referenceBytes, files.reduce((t, f) => t + bytes(tree, f), 0), `${tree} ${name}: the route's files are the whole cost`);
      totals[name] = r.totals;
    }
    assert.deepEqual([totals.first.entryReads, totals.second.entryReads], [1, 1]);
    assert.deepEqual([totals.first.referenceReads, totals.second.referenceReads], [1, 2]);
    // Shared cost: the entry and wireframes-layout.md on both routes; visual detail adds exactly wireframes-detail.md.
    assert.equal(totals.first.entryBytes + totals.first.referenceBytes, bytes(tree, ENTRY) + bytes(tree, LAYOUT), `${tree}: the shared cost`);
    assert.equal(totals.second.referenceBytes - totals.first.referenceBytes, bytes(tree, DETAIL), `${tree}: the difference is wireframes-detail.md`);
    assert.equal(totals.second.entryBytes, totals.first.entryBytes, `${tree}: one entry read on each route`);
  }
});

test("AC-12-4 catches: a route omitting a required reference, or charging its bytes as another entry read, does not match", () => {
  const dir = tmp("onrails-lean-wireframes-");
  const logs = {
    // Stage 2 without the layout reference detail.md requires.
    omitted: "$ cat .agents/skills/idea/SKILL.md\n$ cat .agents/skills/idea/references/wireframes-detail.md\n",
    // The layout read logged as a second entry read: the reader dedupes inside one call, so each read is its own call.
    asEntry: "$ cat .agents/skills/idea/SKILL.md\n$ cat .agents/skills/idea/references/wireframes-detail.md\n$ cat .agents/skills/idea/SKILL.md\n",
  };
  for (const [name, text] of Object.entries(logs)) put(dir, `${name}.txt`, text);
  for (const tree of TREES) {
    const want = expected(tree, ROUTES.second);
    const a = replay(tree, join(dir, "omitted.txt")).skills.idea;
    assert.notDeepEqual(a, want, `${tree}: omitting wireframes-layout.md from stage 2 is caught`);
    assert.equal(a.referenceBytes, bytes(tree, DETAIL));
    const b = replay(tree, join(dir, "asEntry.txt")).skills.idea;
    assert.notDeepEqual(b, want, `${tree}: charging wireframes-layout.md as an entry read is caught`);
    assert.equal(b.entryBytes, 2 * bytes(tree, ENTRY));
    // Stage 1 without its reference is caught too.
    put(dir, "entry-only.txt", "$ cat .agents/skills/idea/SKILL.md\n");
    assert.notDeepEqual(replay(tree, join(dir, "entry-only.txt")).skills.idea, expected(tree, ROUTES.first), `${tree}: stage 1 without wireframes-layout.md is caught`);
  }
});
