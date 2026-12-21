// #3277 slice 1 (M1): two saved routes through `ask` for "a routine clarification versus a sandbox that cannot install
// packages", replayed with the existing reader scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop
// logs, not measured sessions; no model call, no ask is sent, no install is tried and preflight is not run.
//
// Route explanation (the step that selects each file, current instructions on aimain). Both routes start at the same
// entry and are captured through the point where they differ.
// - first.txt, a routine clarification: the agent needs one ordinary answer from the person, with no blocker.
//   1. ask/SKILL.md: the entry. AGENTS.md sends every agent to its "Who you're working with" section first.
//   2. ask/references/exceptions.md: Steps, step 1, "**Before an owner request**, follow `references/exceptions.md`".
//   Nothing in the question is a sandbox blocker, so "Try before you block" selects no reference.
// - second.txt, the sandbox cannot install packages (a blocked install).
//   1. ask/SKILL.md: the same entry (the cost both routes share).
//   2. ask/references/preflight.md: the first setup-specific read. Steps, step 1 says "A blocker? Climb \"Try before
//      you block\" first", before its owner-request bullet, and that section's "**Sandbox blockers** (a blocked
//      install, ...)" line ends "`references/preflight.md` has the steps"; the References row agrees ("a sandbox
//      blocker shows up: an install"). This is where the two routes differ. Preflight's ladder decides what comes
//      next (fixed in the sandbox, or one message), so later reads are outside this capture.
// Signed difference: second minus first is bytes(preflight.md) - bytes(exceptions.md) in each tree; the entry is shared.
// The logs use paths the reader matches in either tree, so the expected bytes come from the files on disk, not from
// constants, and each route must resolve to the same ordered relative paths in both trees.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/ask-preflight");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "ask/SKILL.md";
const EXCEPTIONS = "ask/references/exceptions.md";
const PREFLIGHT = "ask/references/preflight.md";
const ROUTES = { first: [ENTRY, EXCEPTIONS], second: [ENTRY, PREFLIGHT] };

/** Independent size: UTF-8 bytes of the file's text, cross-checked against the file system. */
function bytes(root, rel) {
  const path = join(root, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${path} is valid UTF-8 of its stat size`);
  return size;
}

function replay(skillsDir, log) {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", skillsDir, log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The reader's ask row for a route that reads `files`, each once, priced from `root`. */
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

/** The ordered relative paths a log selects in one tree: every read must exist there. */
function pathsIn(root, log) {
  return readsIn(log).map((rel) => {
    assert.ok(existsSync(join(root, rel)), `${root}: ${rel} resolves`);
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

test("AC-ask-1: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const steps = section(entry, "Steps");
    const step1 = steps.slice(steps.indexOf("1. **Pick the level**"));
    assert.match(step1, /A blocker\? Climb "Try before you block" first\./, `${tree}: a blocker climbs the ladder before the request`);
    assert.ok(step1.indexOf("Try before you block") < step1.indexOf("**Before an owner request**"), `${tree}: the ladder comes first in step 1`);
    assert.match(steps, /\*\*Before an owner request\*\*, follow `references\/exceptions\.md`/, `${tree}: a routine question selects exceptions.md`);
    assert.match(section(entry, "Try before you block"), /\*\*Sandbox blockers\*\* \(a blocked install,[^\n]*`references\/preflight\.md` has the steps\./, `${tree}: a blocked install selects preflight.md`);
    assert.match(section(entry, "References"), /\| `references\/preflight\.md` \| [^\n]*a sandbox blocker shows up: an install/, `${tree}: the References row agrees`);
    const preflight = readFileSync(join(REPO, tree, PREFLIGHT), "utf8");
    assert.match(preflight, /## Fix everything in one batch/, `${tree}: preflight.md holds the ladder`);
  }
  const first = readsIn(join(EXAMPLES, "first.txt"));
  const second = readsIn(join(EXAMPLES, "second.txt"));
  assert.deepEqual(first, ROUTES.first);
  assert.deepEqual(second, ROUTES.second);
  assert.ok(!first.includes(PREFLIGHT), "the routine question omits preflight.md");
  assert.ok(second.includes(PREFLIGHT), "the blocked install includes preflight.md");
  assert.equal(first[0], second[0], "both routes share the same entry");
  assert.equal(second.indexOf(PREFLIGHT), 1, "preflight.md is the first setup-specific read, right after the entry");
});

test("AC-ask-1: each saved route, replayed separately per skill tree, totals the actual UTF-8 sizes with zero unresolved reads", () => {
  for (const tree of TREES) {
    const root = join(REPO, tree);
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(root, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.ask, expected(root, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.ask, `${tree} ${name}: only ask is read`);
      assert.equal(r.skills.ask.unresolved, 0, `${tree} ${name}: zero unresolved reads`);
      assert.equal(total(r.skills.ask), files.reduce((t, f) => t + bytes(root, f), 0), `${tree} ${name}: total is the sum of file sizes`);
      rows[name] = r.skills.ask;
    }
    assert.equal(rows.first.entryBytes, rows.second.entryBytes, `${tree}: both routes carry the same entry cost`);
    assert.equal(total(rows.second) - total(rows.first), bytes(root, PREFLIGHT) - bytes(root, EXCEPTIONS), `${tree}: the signed difference is preflight.md minus exceptions.md`);
  }
});

test("AC-ask-1 catches: a blocked-install route skipping preflight.md, or counting only the entry file, does not match", () => {
  const dir = tmp("onrails-lean-preflight-");
  const skipped = join(dir, "skipped.txt");
  put(dir, "skipped.txt", "$ cat .agents/skills/ask/SKILL.md\n");
  const entryOnly = join(dir, "entry-only.txt");
  put(dir, "entry-only.txt", "$ cat .agents/skills/ask/SKILL.md\n$ cat .agents/skills/ask/SKILL.md\n");
  for (const tree of TREES) {
    const root = join(REPO, tree);
    const want = expected(root, ROUTES.second);
    const a = replay(root, skipped).skills.ask;
    assert.notDeepEqual(a, want, `${tree}: skipping the conditional read is caught`);
    assert.equal(total(want) - total(a), bytes(root, PREFLIGHT));
    const b = replay(root, entryOnly).skills.ask;
    assert.notDeepEqual(b, want, `${tree}: counting only the entry file is caught`);
    assert.equal(b.referenceBytes, 0);
  }
});

test("AC-3277-1: each task selects the same ordered relative paths in both mirrors", () => {
  for (const name of Object.keys(ROUTES)) {
    const log = join(EXAMPLES, `${name}.txt`);
    const [a, b] = TREES.map((tree) => pathsIn(join(REPO, tree), log));
    assert.deepEqual(a, ROUTES[name], `${TREES[0]} ${name}`);
    assert.deepEqual(b, a, `${name}: both mirrors select the same ordered paths`);
  }
});

test("AC-3277-1 catches: a different reference with the same byte count totals the same but selects other paths", () => {
  const skills = tmp("onrails-lean-preflight-tree-");
  const root = join(REPO, TREES[0]);
  for (const rel of ROUTES.second) put(skills, rel, readFileSync(join(root, rel), "utf8"));
  const decoy = "ask/references/decoy.md";
  put(skills, decoy, "x".repeat(bytes(root, PREFLIGHT)));
  const logs = tmp("onrails-lean-preflight-logs-");
  put(logs, "decoy.txt", `$ cat .agents/skills/${ENTRY}\n$ cat .agents/skills/${decoy}\n`);
  const real = replay(skills, join(EXAMPLES, "second.txt")).skills.ask;
  const swapped = replay(skills, join(logs, "decoy.txt")).skills.ask;
  assert.deepEqual(swapped, real, "the byte totals alone cannot tell the two routes apart");
  assert.notDeepEqual(pathsIn(skills, join(logs, "decoy.txt")), pathsIn(skills, join(EXAMPLES, "second.txt")), "the path lists do");
});
