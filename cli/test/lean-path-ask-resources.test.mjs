// #3277 slice 2 (M1): two saved routes through `ask` for "the same local check fails: a transient timeout versus an
// out-of-memory exit", replayed with the existing reader scripts/lean/reference-cost.mjs against both skill trees.
// Synthetic loop logs, not measured sessions; no model call, and neither check nor any ladder rung is run.
//
// Route explanation (the step that selects each file, current instructions on aimain). Both routes start from the same
// failed local check (`node --test`) in a session whose recorded input is typing, so voice.md is skipped. Neither route
// sends an owner request, so the entry's step 1 (references/exceptions.md) is not reached. Rule 15 is only cited for the
// timer and try limit, so agent-rules.md is not a required read.
// - first.txt, the check timed out once (a tool fault).
//   1. ask/SKILL.md: the entry. AGENTS.md sends every agent to its "Who you're working with" section first.
//   Its "Try before you block" step 1 settles it in place: "A command failed on a tool fault (a timeout, ...)? Run it
//   again once as one plain command". The retry passes, so nothing further is opened.
// - second.txt, the same check exits out of memory.
//   1. ask/SKILL.md: the same entry (the cost both routes share).
//   2. ask/references/resources.md: selected by the entry's "Short on memory, disk or CPU" ("A check died out of
//      memory ... Load `references/resources.md` now") and its References row ("The machine is short on memory").
//      Its six rungs are commands (procs.mjs, `node --test --test-concurrency=1`, `/usr/bin/time -v`) or point back at
//      sections of the entry already read ("Try before you block", "A running job"). The stack pack's low-memory form
//      applies to a TanStack Start project only, and this check is a plain Node test, so no stack file is read.
// Signed difference: second minus first is +bytes(resources.md) in each tree; the entry is shared.
// Both trees hold the same `ask` files, and the logs use paths the reader matches in either tree, so the data is reusable
// with either revision of the kit: the expected bytes come from the files on disk, not from constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/ask-resources");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "ask/SKILL.md";
const RESOURCES = "ask/references/resources.md";
const ROUTES = { first: [ENTRY], second: [ENTRY, RESOURCES] };

/** Independent size: UTF-8 bytes of the file's text, cross-checked against the file system. */
function bytes(root, rel) {
  const path = join(root, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${rel} is valid UTF-8 of its stat size`);
  return size;
}
const treeBytes = (tree, rel) => bytes(join(REPO, tree), rel);

function replay(skills, log) {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", skills, log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The reader's ask row for a route that reads `files`, each once, priced from the skills folder `root`. */
function expected(root, files) {
  const entry = bytes(root, ENTRY);
  const refs = files.filter((f) => f !== ENTRY);
  return {
    entryReads: files.includes(ENTRY) ? 1 : 0,
    entryBytes: files.includes(ENTRY) ? entry : 0,
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, f) => t + bytes(root, f), 0),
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

/** The ordered relative paths a log selects in one mirror, each resolved to a file that exists there. */
function selected(root, log) {
  return readsIn(log).map((rel) => {
    assert.ok(existsSync(join(root, rel)), `${rel} exists under ${root}`);
    return rel;
  });
}

const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.notEqual(start, -1, `has "${heading}"`);
  const end = text.indexOf("\n## ", start + 3);
  return text.slice(start, end === -1 ? undefined : end);
};

const total = (row) => row.entryBytes + row.referenceBytes;
const sha = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

test("AC-ask-2: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const resources = readFileSync(join(REPO, tree, RESOURCES), "utf8");
    const tryFirst = section(entry, "Try before you block");
    // first: a timeout is a tool fault, retried once in place.
    assert.match(tryFirst, /A command failed on a tool fault \(a timeout, a network error, a service's error\)\? Run it again once as one plain command/, `${tree}: a timeout is retried from the entry`);
    // second: an out-of-memory exit selects resources.md.
    assert.match(tryFirst, /A check died out of memory, the disk filled, the machine crawls, or free memory is under a floor you set\? Load `references\/resources\.md` now/, `${tree}: only memory pressure selects resources.md`);
    assert.match(tryFirst, /Never ask the person to free memory, disk or CPU\./, `${tree}: memory pressure is never the person's`);
    assert.match(section(entry, "References"), /\| `references\/resources\.md` \| The machine is short on memory, disk or CPU:/, `${tree}: the References row agrees`);
    // resources.md opens no further kit file: its rungs are commands or point back to the entry.
    assert.match(resources, /The main file's "Try before you block" holds the limits/, `${tree}: resources.md points back to the entry`);
    assert.match(resources, /`node --test --test-concurrency=1`/, `${tree}: a plain Node check has its own smaller form`);
    assert.match(resources, /`pnpm check:lowmem` in TanStack Start/, `${tree}: the stack pack form is for TanStack Start only`);
    assert.doesNotMatch(resources, /references\/[a-z-]+\.md/, `${tree}: resources.md selects no further reference`);
  }
  const first = readsIn(join(EXAMPLES, "first.txt"));
  const second = readsIn(join(EXAMPLES, "second.txt"));
  assert.deepEqual(first, ROUTES.first);
  assert.deepEqual(second, ROUTES.second);
  assert.ok(!first.includes(RESOURCES), "the retry route omits resources.md");
  assert.deepEqual(second.slice(0, first.length), first, "both routes share the same reads up to where they differ");
});

test("AC-ask-2: each saved route, replayed separately per skill tree, totals the actual UTF-8 sizes with zero unresolved reads", () => {
  for (const tree of TREES) {
    const root = join(REPO, tree);
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(root, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.ask, expected(root, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.ask, `${tree} ${name}: only ask is read`);
      assert.equal(r.skills.ask.unresolved, 0, `${tree} ${name}: zero unresolved reads`);
      assert.equal(total(r.skills.ask), files.reduce((t, f) => t + treeBytes(tree, f), 0), `${tree} ${name}: total is the sum of file sizes`);
      rows[name] = r.skills.ask;
    }
    assert.equal(rows.first.entryBytes, rows.second.entryBytes, `${tree}: both routes carry the same entry cost`);
    assert.equal(rows.first.referenceBytes, 0, `${tree}: the retry route reads no reference`);
    assert.equal(total(rows.second) - total(rows.first), treeBytes(tree, RESOURCES), `${tree}: the memory route adds exactly resources.md`);
    assert.ok(total(rows.second) - total(rows.first) > 0, `${tree}: the signed difference is positive`);
  }
});

test("AC-3277-2: each task selects the same ordered relative paths, with the same contents, on both mirrors", () => {
  for (const name of Object.keys(ROUTES)) {
    const log = join(EXAMPLES, `${name}.txt`);
    const [a, b] = TREES.map((tree) => selected(join(REPO, tree), log));
    assert.deepEqual(a, ROUTES[name], `${name}: ${TREES[0]} selects the route's paths`);
    assert.deepEqual(b, a, `${name}: both mirrors select the same ordered paths`);
    for (const rel of a) {
      assert.equal(sha(join(REPO, TREES[1], rel)), sha(join(REPO, TREES[0], rel)), `${name}: ${rel} is the same file on both mirrors`);
    }
  }
});

test("AC-ask-2 catches: a memory route skipping resources.md, or counting only the entry file, does not match", () => {
  const dir = tmp("onrails-lean-resources-");
  const skipped = join(dir, "skipped.txt");
  put(dir, "skipped.txt", "$ cat .agents/skills/ask/SKILL.md\n");
  // A resources.md read logged as a second entry read: each line is its own call, so the entry is charged twice.
  const asEntry = join(dir, "as-entry.txt");
  put(dir, "as-entry.txt", "$ cat .agents/skills/ask/SKILL.md\n$ cat .agents/skills/ask/SKILL.md\n");
  for (const tree of TREES) {
    const root = join(REPO, tree);
    const want = expected(root, ROUTES.second);
    const a = replay(root, skipped).skills.ask;
    assert.notDeepEqual(a, want, `${tree}: skipping the conditional read is caught`);
    assert.equal(total(want) - total(a), treeBytes(tree, RESOURCES));
    const b = replay(root, asEntry).skills.ask;
    assert.notDeepEqual(b, want, `${tree}: counting only the entry file is caught`);
    assert.equal(b.referenceBytes, 0);
  }
});

test("AC-3277-2 catches: a different reference with the same byte count prices the same but selects another path", () => {
  // A synthetic mirror where another reference has exactly resources.md's size: the reader's byte row cannot tell them
  // apart, so the path list is what separates the routes.
  const dir = tmp("onrails-lean-resources-mirror-");
  const root = join(dir, "skills");
  const size = treeBytes(TREES[0], RESOURCES);
  put(root, ENTRY, readFileSync(join(REPO, TREES[0], ENTRY), "utf8"));
  put(root, RESOURCES, "r".repeat(size));
  put(root, "ask/references/other.md", "o".repeat(size));
  const swapped = join(dir, "swapped.txt");
  put(dir, "swapped.txt", "$ cat .agents/skills/ask/SKILL.md\n$ cat .agents/skills/ask/references/other.md\n");
  const right = replay(root, join(EXAMPLES, "second.txt")).skills.ask;
  const wrong = replay(root, swapped).skills.ask;
  assert.deepEqual(wrong, right, "the swapped reference costs the same bytes");
  assert.deepEqual(wrong, expected(root, ROUTES.second));
  assert.notDeepEqual(selected(root, swapped), selected(root, join(EXAMPLES, "second.txt")), "the path comparison catches the swap");
});
