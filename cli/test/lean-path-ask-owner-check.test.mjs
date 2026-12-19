// #3104 slice 3 (M1): two saved routes through `ask` for "a check only the owner can perform", replayed with the existing
// reader scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not measured sessions; no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain):
// - first.txt, the agent can verify a local preview itself.
//   1. ask/SKILL.md: the entry. AGENTS.md sends every agent to its "Who you're working with" section first.
//   The entry's "A check only the person can run" section loads references/owner-check.md only when a check needs real
//   hardware, an init system or a device the sandbox can't run. A local preview runs in the sandbox, so the agent checks
//   it itself and no reference is opened. Total: the entry alone.
// - second.txt, a device check needs a human observation.
//   1. ask/SKILL.md: the same entry (the cost both routes share).
//   2. ask/references/owner-check.md: selected by the entry's "A check only the person can run" ("Load
//      `references/owner-check.md` now"), because the sandbox can't run the device.
//   3. ask/references/exceptions.md: owner-check.md says below Full the ask is "one ⏳ decision (the main file's steps 0
//      to 6)"; the entry's step 1 says "Before an owner request, follow `references/exceptions.md`". The entry is already
//      read, so going back to its steps costs no new read.
//   Step 0 only cites agent-rules.md for rule 16 and gives the search itself, so it is not a required read.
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
const EXAMPLES = join(REPO, "scripts/lean/examples/ask-owner-check");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "ask/SKILL.md";
const OWNER = "ask/references/owner-check.md";
const EXCEPTIONS = "ask/references/exceptions.md";
const ROUTES = { first: [ENTRY], second: [ENTRY, OWNER, EXCEPTIONS] };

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
  assert.notEqual(start, -1, `the entry has "${heading}"`);
  const end = text.indexOf("\n## ", start + 3);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-12-3: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const owner = readFileSync(join(REPO, tree, OWNER), "utf8");
    const check = section(entry, "A check only the person can run");
    assert.match(check, /real hardware, an init system or a device the sandbox can't run/, `${tree}: the condition that separates the routes`);
    assert.match(check, /Load `references\/owner-check\.md` now/, `${tree}: the entry selects owner-check.md`);
    assert.match(owner, /\*\*Below Full:\*\* one ⏳ decision \(the main file's steps 0 to 6\)/, `${tree}: owner-check sends the ask back to the entry's steps`);
    assert.match(section(entry, "Steps"), /\*\*Before an owner request\*\*, follow `references\/exceptions\.md`/, `${tree}: step 1 selects exceptions.md`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-12-3: each saved route, replayed separately per skill tree, accounts for its entry and reference reads with zero unresolved paths", () => {
  for (const tree of TREES) {
    const shared = bytes(tree, ENTRY);
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.ask, expected(tree, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.ask, `${tree} ${name}: only ask is read`);
      assert.equal(r.skills.ask.entryBytes, shared, `${tree} ${name}: both routes carry the same shared entry cost`);
    }
    const second = replay(tree, join(EXAMPLES, "second.txt")).skills.ask;
    assert.equal(second.referenceBytes, bytes(tree, OWNER) + bytes(tree, EXCEPTIONS), `${tree}: the device route adds owner-check and exceptions`);
  }
});

test("AC-12-3 catches: a route omitting owner-check.md, or charging its bytes as another entry read, does not match", () => {
  const dir = tmp("onrails-lean-owner-check-");
  const omitted = join(dir, "omitted.txt");
  put(dir, "omitted.txt", "$ cat .agents/skills/ask/SKILL.md\n$ cat .agents/skills/ask/references/exceptions.md\n");
  // An owner-check read logged as a second entry read: the reader dedupes it inside one call, so put it in its own call.
  const asEntry = join(dir, "as-entry.txt");
  put(dir, "as-entry.txt", "$ cat .agents/skills/ask/SKILL.md\n$ cat .agents/skills/ask/SKILL.md\n$ cat .agents/skills/ask/references/exceptions.md\n");
  for (const tree of TREES) {
    const want = expected(tree, ROUTES.second);
    const a = replay(tree, omitted).skills.ask;
    assert.notDeepEqual(a, want, `${tree}: omitting the required reference is caught`);
    assert.equal(a.referenceBytes, bytes(tree, EXCEPTIONS));
    const b = replay(tree, asEntry).skills.ask;
    assert.notDeepEqual(b, want, `${tree}: charging the reference as an entry read is caught`);
    assert.equal(b.entryBytes, 2 * bytes(tree, ENTRY));
  }
});
