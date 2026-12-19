// #3104 slice 5 (M1): two saved routes through `ask` for "separate transcription corrections from unresolved choices",
// replayed with the existing reader scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not
// measured sessions; no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain). Both routes are below Full, for a
// person whose recorded `input` is voice or both.
// - first.txt, an established pronunciation resolves a name ("use 10 stack start", where TanStack is a built-in kit name).
//   1. ask/SKILL.md: the entry. AGENTS.md sends every agent to its "Who you're working with" section first.
//   2. ask/references/voice.md: selected by that section ("For voice or both, read `references/voice.md`"). Its "Read by
//      sound" section settles the reading: never correct or comment on the wording, write TanStack Start and ask nothing.
//      A stack pick is cheap to undo, so "Confirm only in a risky spot" says take the likely reading and go on.
// - second.txt, two plausible names change the requested action (a dictated name fits two repo names, and each picks a
//   different thing that gets changed).
//   1. ask/SKILL.md: the same entry.
//   2. ask/references/voice.md: the same selection. Its "Confirm only in a risky spot" names this case ("a name or number
//      that picks which account, environment or thing gets changed"); the reading is a guess, so confirm before the step
//      in one line, ask nothing else and, below Full, wait. voice.md itself gives the confirm's exact form, so it is not
//      the entry's "Needs you" message and the entry's step 1 (references/exceptions.md) is not reached. Saving the
//      confirmed reading runs `voice.mjs add` (a script, not a file read).
// So the choice is made inside voice.md: both routes read the same two files, and their whole cost is shared.
// Running `voice.mjs` once per session is a script run, not a kit file read, so the logs leave it out.
// Both trees hold the same `ask` files, and the logs use paths the reader matches in either tree, so the data is reusable
// with either revision of the kit: the expected bytes come from the files on disk, not from constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/ask-voice");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "ask/SKILL.md";
const VOICE = "ask/references/voice.md";
const ROUTES = { first: [ENTRY, VOICE], second: [ENTRY, VOICE] };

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

/** The reader's ask row for a route that reads `files`, each once. */
function expected(tree, files) {
  const entry = bytes(tree, ENTRY);
  const refs = files.filter((f) => f !== ENTRY);
  return {
    entryReads: files.includes(ENTRY) ? 1 : 0,
    entryBytes: files.includes(ENTRY) ? entry : 0,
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

const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.notEqual(start, -1, `the file has "${heading}"`);
  const end = text.indexOf("\n## ", start + 3);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-12-5: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const voice = readFileSync(join(REPO, tree, VOICE), "utf8");
    assert.match(section(entry, "Who you're working with"), /For voice or both, read `references\/voice\.md`/, `${tree}: the entry selects voice.md`);
    // first: an established pronunciation is a silent correction.
    const sound = section(voice, "Read by sound");
    assert.match(sound, /\*\*Never correct or comment on the wording\.\*\*/, `${tree}: a correction is never raised`);
    assert.match(sound, /write TanStack Start and ask nothing/, `${tree}: the established reading resolves the name`);
    assert.match(section(voice, "The glossary"), /The kit's own names \(onRails, TanStack,/, `${tree}: TanStack is a built-in name`);
    // second: two plausible names that change the action are a risky spot, confirmed in one line inside voice.md.
    const risky = section(voice, "Confirm only in a risky spot");
    assert.match(risky, /Cheap to undo \(a stack pick, a doc, a draft, a name in a plan\)\? Take the likely reading and go on/, `${tree}: the first route goes on`);
    assert.match(risky, /a name or number that picks which account, environment or thing gets changed/, `${tree}: the condition that separates the routes`);
    assert.match(risky, /Confirm before the step, in one line, with your reading/, `${tree}: voice.md gives the confirm itself`);
    assert.match(risky, /Ask nothing else\./, `${tree}: the confirm is not the entry's Needs you message`);
    assert.match(risky, /\*\*Below Full:\*\* wait, then do what they confirm\./, `${tree}: below Full the route waits`);
    assert.doesNotMatch(voice, /references\/[a-z-]+\.md/, `${tree}: voice.md selects no further reference`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-12-5: each saved route, replayed separately per skill tree, accounts for its entry and reference reads with zero unresolved paths", () => {
  for (const tree of TREES) {
    const results = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.ask, expected(tree, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.ask, `${tree} ${name}: only ask is read`);
      results[name] = r.skills.ask;
    }
    // Both routes require the same two files: the whole cost is shared, and the choice adds no read.
    assert.deepEqual(results.first, results.second, `${tree}: both routes carry the same shared cost`);
    assert.equal(results.first.entryBytes + results.first.referenceBytes, bytes(tree, ENTRY) + bytes(tree, VOICE), `${tree}: shared = entry + voice.md`);
  }
});

test("AC-12-5 catches: a route omitting voice.md, or charging its bytes as another entry read, does not match", () => {
  const dir = tmp("onrails-lean-voice-");
  const omitted = join(dir, "omitted.txt");
  put(dir, "omitted.txt", "$ cat .agents/skills/ask/SKILL.md\n");
  // A voice.md read logged as a second entry read: each line is its own call, so the entry is charged twice.
  const asEntry = join(dir, "as-entry.txt");
  put(dir, "as-entry.txt", "$ cat .agents/skills/ask/SKILL.md\n$ cat .agents/skills/ask/SKILL.md\n");
  for (const tree of TREES) {
    for (const name of Object.keys(ROUTES)) {
      const want = expected(tree, ROUTES[name]);
      const a = replay(tree, omitted).skills.ask;
      assert.notDeepEqual(a, want, `${tree} ${name}: omitting the required reference is caught`);
      assert.equal(a.referenceBytes, 0);
      const b = replay(tree, asEntry).skills.ask;
      assert.notDeepEqual(b, want, `${tree} ${name}: charging the reference as an entry read is caught`);
      assert.equal(b.entryBytes, 2 * bytes(tree, ENTRY));
    }
  }
});
