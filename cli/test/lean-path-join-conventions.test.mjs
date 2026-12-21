// #3276 slice 2 (M1): two saved routes through `join`, from the same entry, replayed with the existing reader
// scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not measured sessions; no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain). Both routes are below Full, at
// Recommended, for a person whose recorded `input` is typing, with no ✗ preflight row.
// - first.txt, checking that the repo runs (step 3, "Make it run": install, build, test and start it locally).
//   1. join/SKILL.md: the entry, /join.
//   2. join/references/automation-choice.md: selected by step 0 ("Open `references/automation-choice.md` now"), which
//      comes before step 1 reads anything. It is the short form of `automation`'s tables, so the automation entry is
//      not read (only a Custom pick asks its step 3).
//   Then steps 1, 2 and 3 read only project files (instruction files, hooks, scripts, README, manifest, CI config, the
//   tree) and run commands; none selects a kit file. The voice question runs `voice.mjs` (a script); `ask`'s
//   references/voice.md is read only for voice or both, and `ask`'s references/preflight.md only on a ✗ row.
//   `preflight.mjs --mark-read` is a command. Step 3's installs and checks run in a background sub-agent.
// - second.txt, comparing the repo's conventions (step 4, "Compare conventions", once the repo runs).
//   1-2. The same entry and the same step 0 read: the routes are identical up to the end of step 3.
//   3. join/references/conventions.md: selected by step 4 ("Open `references/conventions.md` now and follow it") and its
//      References row ("the repo runs and you compare its conventions"). The routes differ here. The comparison itself
//      runs in a background sub-agent, so the kit guides it names (`guide/app-conventions.md`, `guide/code-style.md`,
//      also in `build`'s references/) are read there, not in this thread.
// The signed difference (second minus first) is exactly conventions.md: comparing conventions costs one short join
// reference over checking that the repo runs, and no second skill entry.
// Both trees hold the same `join` files, and the logs use paths the reader matches in either tree, so the data is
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
const EXAMPLES = join(REPO, "scripts/lean/examples/join-conventions");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "join/SKILL.md";
const AUTOMATION_CHOICE = "join/references/automation-choice.md";
const CONVENTIONS = "join/references/conventions.md";
const ROUTES = {
  first: [ENTRY, AUTOMATION_CHOICE],
  second: [ENTRY, AUTOMATION_CHOICE, CONVENTIONS],
};
const READ_SKILLS = ["join"];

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
  const hasEntry = mine.includes(entryFile);
  return {
    entryReads: hasEntry ? 1 : 0,
    entryBytes: hasEntry ? bytes(tree, entryFile) : 0,
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, f) => t + bytes(tree, f), 0),
    unresolved: 0,
    loadWeighted: mine.length ? mine.length * bytes(tree, entryFile) : 0,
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

const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.notEqual(start, -1, `has "${heading}"`);
  const end = text.indexOf("\n## ", start + 3);
  return text.slice(start, end === -1 ? undefined : end);
};

/** Step `n` of join's numbered Steps list, up to the next step or the end of the section. */
const step = (steps, n) => {
  const start = steps.indexOf(`\n${n}. **`);
  assert.notEqual(start, -1, `has step ${n}`);
  const end = steps.indexOf(`\n${n + 1}. **`, start + 1);
  return steps.slice(start, end === -1 ? undefined : end);
};

const sum = (tree, files) => files.reduce((t, f) => t + bytes(tree, f), 0);

test("AC-join-2: the selections in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const text = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const steps = section(text, "Steps");
    const refs = section(text, "References");
    // Before step 0: only the preflight command; preflight.md is read only on a ✗ row.
    const before0 = steps.slice(0, steps.indexOf("\n0. **"));
    assert.match(before0, /A `✗` row\? Follow `\.\.\/ask\/references\/preflight\.md`/, `${tree}: preflight.md is only on a ✗ row`);
    assert.doesNotMatch(before0, /Open `|Load `/, `${tree}: no intermediate read before step 0`);
    // Shared read: step 0 selects automation-choice.md, and the References row agrees.
    const s0 = step(steps, 0);
    assert.match(s0, /Open `references\/automation-choice\.md` now/, `${tree}: step 0 selects automation-choice.md`);
    assert.match(refs, /\| `references\/automation-choice\.md` \| Step 0: /, `${tree}: the automation-choice References row`);
    assert.match(readFileSync(join(REPO, tree, AUTOMATION_CHOICE), "utf8"), /Short form of `automation`'s "The four levels" and "The switches"\./, `${tree}: the automation entry is not needed`);
    // The voice question after step 0 opens voice.md only for voice or both; the route records typing.
    assert.match(s0, /Voice or both\? Open `ask`'s `references\/voice\.md`/, `${tree}: voice.md is conditional`);
    assert.equal((s0.match(/Open `/g) ?? []).length, 2, `${tree}: step 0 holds only the automation-choice read and the conditional voice read`);
    // first.txt stops at step 3: steps 1, 2 and 3 select no kit file.
    for (const n of [1, 2, 3]) assert.doesNotMatch(step(steps, n), /Open `|Load `/, `${tree}: step ${n} selects no kit file`);
    assert.match(step(steps, 3), /\*\*Make it run\.\*\* Install, build, test and start it locally\./, `${tree}: step 3 checks that the repo runs`);
    // second.txt: step 4 is where the routes differ, and it selects conventions.md; the References row agrees.
    assert.match(step(steps, 4), /\*\*Compare conventions\.\*\* Open `references\/conventions\.md` now and follow it/, `${tree}: step 4 selects conventions.md`);
    assert.match(refs, /\| `references\/conventions\.md` \| Step 4: the repo runs and you compare its conventions with the kit's\. \|/, `${tree}: the conventions References row`);
    assert.ok(text.indexOf("\n3. **") < text.indexOf("\n4. **"), `${tree}: step 3 comes before step 4`);
    // The kit guides conventions.md names are read by its background sub-agent, not in this thread.
    const conv = readFileSync(join(REPO, tree, CONVENTIONS), "utf8");
    assert.match(conv, /Run it in a background sub-agent/, `${tree}: the comparison runs in the background`);
    assert.doesNotMatch(conv, /Open `|Load `/, `${tree}: conventions.md selects no further read in this thread`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-join-2: each route, replayed per skill tree, matches the sum of actual UTF-8 file sizes with zero unresolved reads", () => {
  for (const tree of TREES) {
    const totals = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      for (const skill of READ_SKILLS) assert.deepEqual(r.skills[skill], expected(tree, skill, files), `${tree} ${name}: ${skill}`);
      for (const [skill, row] of Object.entries(r.skills)) {
        if (!READ_SKILLS.includes(skill)) assert.equal(row.entryReads + row.referenceReads + row.unresolved, 0, `${tree} ${name}: ${skill} is not read`);
      }
      assert.equal(r.totals.unresolved, 0, `${tree} ${name}: zero unresolved reads`);
      assert.equal(r.totals.entryBytes + r.totals.referenceBytes, sum(tree, files), `${tree} ${name}: the total is the sum of its files`);
      totals[name] = r.totals;
    }
    assert.equal(totals.first.entryReads, 1);
    assert.equal(totals.first.referenceReads, 1);
    assert.equal(totals.second.entryReads, 1);
    assert.equal(totals.second.referenceReads, 2);
    // The signed difference, second minus first: conventions.md in, nothing out.
    const cost = (t) => t.entryBytes + t.referenceBytes;
    assert.equal(cost(totals.second) - cost(totals.first), bytes(tree, CONVENTIONS), `${tree}: the signed difference`);
    assert.equal(totals.second.referenceBytes - totals.first.referenceBytes, bytes(tree, CONVENTIONS), `${tree}: conventions.md is charged as a reference`);
    assert.equal(totals.second.entryBytes, totals.first.entryBytes, `${tree}: both routes share the one entry`);
    assert.ok(ROUTES.second.includes(CONVENTIONS) && !ROUTES.first.includes(CONVENTIONS), "the second includes conventions.md, the first omits it");
  }
});

test("AC-join-2 catches: skipping conventions.md, or counting only the entry file, does not match", () => {
  const dir = tmp("onrails-lean-join-conventions-");
  const skipped = join(dir, "skipped.txt");
  put(dir, "skipped.txt", ROUTES.second.filter((f) => f !== CONVENTIONS).map((f) => `$ cat .agents/skills/${f}\n`).join(""));
  const entryOnly = join(dir, "entry-only.txt");
  put(dir, "entry-only.txt", `$ cat .agents/skills/${ENTRY}\n`);
  for (const tree of TREES) {
    const want = expected(tree, "join", ROUTES.second);
    const a = replay(tree, skipped).skills.join;
    assert.notDeepEqual(a, want, `${tree}: skipping the conditional read is caught`);
    assert.equal(want.referenceBytes - a.referenceBytes, bytes(tree, CONVENTIONS));
    const b = replay(tree, entryOnly);
    assert.notEqual(b.totals.entryBytes + b.totals.referenceBytes, sum(tree, ROUTES.second), `${tree}: counting only the entry file is caught`);
    assert.notEqual(b.totals.entryBytes + b.totals.referenceBytes, sum(tree, ROUTES.first), `${tree}: even the run check needs automation-choice.md`);
  }
});
