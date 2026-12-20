// #3200 slice 1 (M1): two saved routes into `idea`'s product grill, replayed with the existing reader
// scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not measured sessions; no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain), at the Recommended level, full
// grill, preflight passing and the voice input already recorded (so neither the preflight nor the voice reference opens):
// - first.txt, the project has no prior answers: a fresh /idea, no kickoff/ folder, no grill log.
//   1. idea/SKILL.md: the entry, /idea.
//   2. automation/SKILL.md: selected by step 0, "Then ask the first question: the automation level (see `automation`).
//      Load `../automation/SKILL.md` and show its four-level table", and the entry's "Each step names the skill to
//      open. Open it before the step". The References row agrees: "Step 0, the kickoff asks for the automation level".
//   3. idea/references/grill.md: selected by step 2, "Open `references/grill.md` and run its product topics". No grill
//      log exists, so its "Resume" section has nothing to read and the grill starts at topic 1, round by round (full
//      grill is the default in "Full or auto").
// - second.txt, a saved answer already resolves the first question: a paused kickoff. kickoff/decisions.md already has
//   the automation-level row step 0 writes ("Write the answer to `kickoff/decisions.md` as a row"), and
//   kickoff/grill-log.md holds the grill mode and the answers recorded so far.
//   1. idea/SKILL.md: the same entry, /idea again.
//   2. automation/SKILL.md is NOT read: the References row loads it only while "the kickoff asks for the automation
//      level", "Not after the level is chosen", and grill.md's "Resume" says "Never ask a ticked topic's questions
//      again" and "The log's answers are the person's: carry them forward".
//   3. idea/references/grill.md: selected by step 2's resume line ("resumes here, at the first topic the grill log's
//      coverage map hasn't ticked (`references/grill.md`, "Resume")") and the References row "a resumed kickoff with a
//      `grill-log.md`". Its "Resume" section reads the coverage map (a project file) and picks up at the first
//      unticked topic, after the last recorded answer.
// Shared cost: idea/SKILL.md and grill.md, one read each on both routes. The routes differ by exactly automation/SKILL.md.
// The other pointers are not kit reads: kickoff/decisions.md, kickoff/grill-log.md and docs/profile.toml are project
// files, the templates are not priced by the reader, and preflight.mjs and voice.mjs are commands. Resuming through
// /back adds back's own entry before this one; that is another route and is left out of both.
// Both trees hold the same `idea` and `automation` files and the logs use paths the reader matches in either tree, so the
// data is reusable with either revision of the kit: the expected bytes come from the files on disk, not constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/idea-grill");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "idea/SKILL.md";
const GRILL = "idea/references/grill.md";
const AUTOMATION = "automation/SKILL.md";
const ROUTES = { first: [ENTRY, AUTOMATION, GRILL], second: [ENTRY, GRILL] };
const SKILLS = ["idea", "automation"];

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

/** The reader's row for `skill` on a route that reads `files`, each once. */
function expected(tree, skill, files) {
  const entryFile = `${skill}/SKILL.md`;
  const mine = files.filter((f) => f.startsWith(`${skill}/`));
  const refs = mine.filter((f) => f !== entryFile);
  const entry = bytes(tree, entryFile);
  return {
    entryReads: mine.includes(entryFile) ? 1 : 0,
    entryBytes: mine.includes(entryFile) ? entry : 0,
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, f) => t + bytes(tree, f), 0),
    unresolved: 0,
    loadWeighted: mine.length * entry,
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

test("AC-12-1: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const grill = readFileSync(join(REPO, tree, GRILL), "utf8");
    const steps = section(entry, "Steps");
    const refs = entry.slice(entry.lastIndexOf("## References"));
    // first.txt: step 0 asks the level and selects the automation entry.
    assert.match(entry, /\*\*Each step names the skill to open\.\*\* Open it before the step/, `${tree}: named skills are opened`);
    assert.match(steps, /\*\*Then ask the first question: the automation level\*\* \(see `automation`\)\. Load `\.\.\/automation\/SKILL\.md` and show its four-level table/, `${tree}: step 0 selects the automation entry`);
    assert.match(steps, /Write the answer to `kickoff\/decisions\.md` as a row/, `${tree}: step 0 saves the level`);
    // second.txt: once the level is saved, the automation entry is not loaded again.
    assert.match(refs, /\| `\.\.\/automation\/SKILL\.md` \| Step 0, the kickoff asks for the automation level: its four-level table\. Not after the level is chosen\. \|/, `${tree}: automation is not read after the level is chosen`);
    // Both routes: step 2 selects grill.md, and a paused kickoff resumes through its "Resume".
    assert.match(steps, /2\. \*\*Product grill\.\*\* Open `references\/grill\.md` and run its product topics\./, `${tree}: step 2 selects grill.md`);
    assert.match(steps, /`\/back` resumes here, at the first topic the grill log's coverage map hasn't ticked \(`references\/grill\.md`, "Resume"\)\./, `${tree}: a paused kickoff resumes at grill.md's Resume`);
    assert.match(refs, /\| `references\/grill\.md` \| Step 2, a resumed kickoff with a `grill-log\.md`/, `${tree}: the References row agrees`);
    const resume = section(grill, "Resume");
    assert.match(resume, /Read its coverage map first and pick up at the first topic it hasn't ticked\. Never ask a ticked topic's questions again, and never start over at topic 1\./, `${tree}: second.txt resumes after the last recorded answer`);
    assert.match(resume, /The log's answers are the person's: carry them forward\./, `${tree}: saved answers are not asked again`);
    assert.match(grill, /- \*\*Full grill\*\* \(the default\): you ask, round by round, as below\./, `${tree}: full grill stays in grill.md`);
    // Neither route needs another kit file: the voice reference is only for an unset input.
    assert.match(steps, /\*\*Then ask once, if `node \.agents\/skills\/ask\/scripts\/voice\.mjs` prints `input: unset`:\*\*/, `${tree}: voice.md is only for an unset input`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-12-1: each saved route, replayed separately per skill tree, accounts for its entry and reference reads with zero unresolved paths", () => {
  for (const tree of TREES) {
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      for (const skill of SKILLS) assert.deepEqual(r.skills[skill], expected(tree, skill, files), `${tree} ${name}: ${skill}`);
      for (const [skill, row] of Object.entries(r.skills)) {
        if (!SKILLS.includes(skill)) assert.equal(row.entryReads + row.referenceReads + row.unresolved, 0, `${tree} ${name}: ${skill} is not read`);
      }
      assert.equal(r.totals.unresolved, 0, `${tree} ${name}: zero unresolved paths`);
      assert.equal(r.totals.entryReads + r.totals.referenceReads, files.length);
      assert.equal(r.totals.entryBytes + r.totals.referenceBytes, files.reduce((t, f) => t + bytes(tree, f), 0), `${tree} ${name}: the route's files are the whole cost`);
    }
    const [first, second] = ["first", "second"].map((n) => replay(tree, join(EXAMPLES, `${n}.txt`)).totals);
    assert.deepEqual([first.entryReads, second.entryReads], [2, 1]);
    assert.deepEqual([first.referenceReads, second.referenceReads], [1, 1]);
    // Shared cost: the idea entry and grill.md on both routes; the fresh route adds exactly the automation entry.
    assert.equal(second.entryBytes + second.referenceBytes, bytes(tree, ENTRY) + bytes(tree, GRILL), `${tree}: the shared cost`);
    assert.equal(first.entryBytes + first.referenceBytes - (second.entryBytes + second.referenceBytes), bytes(tree, AUTOMATION), `${tree}: the difference is the automation entry`);
    assert.equal(second.referenceBytes, bytes(tree, GRILL), `${tree}: grill.md is charged as a reference, not an entry read`);
  }
});

test("AC-12-1 catches: a route omitting grill.md, or charging its bytes as another entry read, does not match", () => {
  const dir = tmp("onrails-lean-grill-");
  const omitted = join(dir, "omitted.txt");
  put(dir, "omitted.txt", "$ cat .agents/skills/idea/SKILL.md\n");
  // A grill.md read logged as a second entry read: the reader dedupes it inside one call, so put it in its own call.
  const asEntry = join(dir, "as-entry.txt");
  put(dir, "as-entry.txt", "$ cat .agents/skills/idea/SKILL.md\n$ cat .agents/skills/idea/SKILL.md\n");
  for (const tree of TREES) {
    for (const name of Object.keys(ROUTES)) {
      const want = expected(tree, "idea", ROUTES[name]);
      const a = replay(tree, omitted).skills.idea;
      assert.notDeepEqual(a, want, `${tree} ${name}: omitting the required reference is caught`);
      assert.equal(a.referenceBytes, 0);
      const b = replay(tree, asEntry).skills.idea;
      assert.notDeepEqual(b, want, `${tree} ${name}: charging the reference as an entry read is caught`);
      assert.equal(b.entryBytes, 2 * bytes(tree, ENTRY));
    }
  }
});
