// #3104 slice 2 (M1): two saved routes through `ask` for "resume a pending question after a restart", replayed with the
// existing reader scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not measured sessions;
// no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain):
// - first.txt, the question is new (no ledger entry yet).
//   1. ask/SKILL.md: the entry. AGENTS.md sends every agent to its "Who you're working with" section first.
//   2. ask/references/ledger.md: selected by the entry's "A job the owner asks for": a new ask is registered "Before
//      acknowledging an owner message or starting its work", and "Registering asks ... Load `references/ledger.md` now".
//      The route uses ledger.md's "Register new asks" section. Its pointer to `coordinate` steps 4 and 10 is for later
//      dispatch and closure, not for registering, so it is not a required read.
// - second.txt, the same question already has a ledger entry (the session restarted).
//   1. ask/SKILL.md: the same entry.
//   2. ask/references/ledger.md: selected by the same sentence ("recovering after a restart ... Load
//      `references/ledger.md` now"). The route uses "Recover after a restart": list the ledger and carry on with the
//      existing IDs, "Don't register again". That section names no further file.
// The two routes differ in which ledger.md section applies, not in what they read: entry plus ledger.md is the shared
// cost, and it is the whole cost of each route. Running ledger.mjs is a command, not a kit read.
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
const EXAMPLES = join(REPO, "scripts/lean/examples/ask-ledger");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "ask/SKILL.md";
const LEDGER = "ask/references/ledger.md";
const ROUTES = { first: [ENTRY, LEDGER], second: [ENTRY, LEDGER] };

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

const section = (text, heading, level = "##") => {
  const start = text.indexOf(`${level} ${heading}`);
  assert.notEqual(start, -1, `has "${heading}"`);
  const end = text.indexOf(`\n${level} `, start + level.length + 1);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-12-2: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const ledger = readFileSync(join(REPO, tree, LEDGER), "utf8");
    const job = section(entry, "A job the owner asks for");
    assert.match(job, /\*\*Before acknowledging an owner message or starting its work\*\*/, `${tree}: a new ask is registered first`);
    assert.match(job, /Registering asks, resuming a retry, recovering after a restart[^?]*\? Load `references\/ledger\.md` now/, `${tree}: one sentence selects ledger.md for both routes`);
    // first.txt: a new question is registered.
    assert.match(section(ledger, "Register new asks"), /ledger\.mjs register --project/, `${tree}: the new-question route registers`);
    // second.txt: an existing entry is recovered, not registered again, and the section names no further file.
    const recover = section(ledger, "Recover after a restart");
    assert.match(recover, /ledger\.mjs list --project <project> --json/, `${tree}: the restart route lists the ledger`);
    assert.match(recover, /carry on with the existing IDs/, `${tree}: the restart route keeps the existing entry`);
    assert.match(recover, /Don't register again/, `${tree}: the restart route does not register`);
    assert.doesNotMatch(recover, /references\/|\.md\b/, `${tree}: recovery requires no other kit read`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-12-2: each saved route, replayed separately per skill tree, accounts for its entry and reference reads with zero unresolved paths", () => {
  for (const tree of TREES) {
    const shared = bytes(tree, ENTRY) + bytes(tree, LEDGER);
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.ask, expected(tree, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.ask, `${tree} ${name}: only ask is read`);
      assert.equal(r.skills.ask.entryBytes + r.skills.ask.referenceBytes, shared, `${tree} ${name}: entry plus ledger.md is the whole cost`);
      rows[name] = r.skills.ask;
    }
    assert.deepEqual(rows.first, rows.second, `${tree}: both routes carry the same shared cost`);
    assert.equal(rows.second.referenceBytes, bytes(tree, LEDGER), `${tree}: ledger.md is charged as a reference, not an entry read`);
  }
});

test("AC-12-2 catches: a route omitting ledger.md, or charging its bytes as another entry read, does not match", () => {
  const dir = tmp("onrails-lean-ledger-");
  const omitted = join(dir, "omitted.txt");
  put(dir, "omitted.txt", "$ cat .agents/skills/ask/SKILL.md\n");
  // A ledger.md read logged as a second entry read: the reader dedupes it inside one call, so put it in its own call.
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
