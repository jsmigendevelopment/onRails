// #3277 slice 3 (M1): two saved routes through `ask` for "a blocked setup the agent can repair locally, versus a
// dashboard step only the person can do", replayed with the existing reader scripts/lean/reference-cost.mjs against both
// skill trees. Synthetic loop logs, not measured sessions; no model call, no dashboard is opened and no message is sent.
//
// Route explanation (the step that selects each file, current instructions on aimain). In both routes the person's
// recorded input is typing, so voice.md is skipped, and the blocker is not a sandbox one (no install, `.git`, port or
// browser), so preflight.md is not loaded. Step 0 only cites agent-rules.md for rule 16 and gives the search itself, so it
// is not a required read.
// - first.txt, a local repair: a check fails on a wrong value in a project config file the agent may edit.
//   1. ask/SKILL.md: the entry. AGENTS.md sends every agent to its "Who you're working with" section first.
//   Nothing more. "Don't ask at all when ... it's a small call you can make yourself. Make it, and write it down", and
//   "Try before you block" route 1 (the session's own tools) clears it, so no ask is sent: neither the "Setup step for
//   you" section nor step 1's exceptions.md applies.
// - second.txt, a step outside the repo: the same check needs a setting switched on in a hosting dashboard, which only
//   the person can reach. No key or secret value is involved, so the `secrets` skill is not loaded.
//   1. ask/SKILL.md: the same entry (the cost both routes share, and where they diverge).
//   2. ask/references/setup-step.md: selected by the entry's "Setup step for you" ("Must the person act outside the
//      repo? ... click a dashboard setting ... Then load `references/setup-step.md` now") and its References row ("The
//      person must complete a step outside the repo"). It gives the message and its one-action rules.
//   3. ask/references/exceptions.md: the setup step goes "in the ask", so the entry's step 1, "**Before an owner
//      request**, follow `references/exceptions.md`", applies before the message is commented and pinged.
// Signed difference: second minus first is +bytes(setup-step.md) + bytes(exceptions.md) in each tree.
// Both trees hold the same `ask` files and the logs use paths the reader matches in either tree, so the expected bytes
// come from the files on disk, not from constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { kitFiles } from "../../scripts/lean/reference-cost.mjs";
import { callsInLine, skillNames } from "../../scripts/lean/usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/ask-setup-step");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "ask/SKILL.md";
const SETUP = "ask/references/setup-step.md";
const EXCEPTIONS = "ask/references/exceptions.md";
const ROUTES = { first: [ENTRY], second: [ENTRY, SETUP, EXCEPTIONS] };
// The reader's own pattern for a kit file inside a call (reference-cost.mjs keeps it private).
const SKILL_FILE = /(?:^|[\s"'=/])skills\/([A-Za-z0-9_-]+)\/(SKILL\.md|references\/[A-Za-z0-9_./-]+)/g;

/** Independent size: UTF-8 bytes of the file's text, cross-checked against the file system. */
function bytes(dir, rel) {
  const path = join(dir, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${path} is valid UTF-8 of its stat size`);
  return size;
}

function replay(dir, log) {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", dir, log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The reader's ask row for a route that reads `files`, each once. */
function expected(dir, files) {
  const entry = bytes(dir, ENTRY);
  const refs = files.filter((f) => f !== ENTRY);
  return {
    entryReads: files.includes(ENTRY) ? 1 : 0,
    entryBytes: files.includes(ENTRY) ? entry : 0,
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, f) => t + bytes(dir, f), 0),
    unresolved: 0,
    loadWeighted: files.length * entry,
  };
}

/**
 * The ordered relative paths a saved log selects in one skill tree: each kit file the reader would price, matched with the
 * reader's own pattern and resolved in that tree's inventory. A path the tree lacks is returned under `missing`.
 */
function selected(dir, log) {
  const files = kitFiles(dir, skillNames(dir));
  const paths = [];
  const missing = [];
  for (const line of readFileSync(log, "utf8").split(/\r?\n/)) {
    for (const call of callsInLine(line)) {
      for (const where of [call.file, call.command]) {
        for (const m of (where ?? "").matchAll(SKILL_FILE)) {
          const key = `${m[1]}/${m[2].replace(/[.]+$/, "")}`;
          (files.has(key) ? paths : missing).push(key);
        }
      }
    }
  }
  return { paths, missing };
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

const total = (row) => row.entryBytes + row.referenceBytes;

test("AC-ask-3: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const setup = readFileSync(join(REPO, tree, SETUP), "utf8");
    const dontAsk = section(entry, "Don't ask at all when");
    assert.match(dontAsk, /it's a small call you can make yourself\. Make it, and write it down/, `${tree}: a local repair sends no ask`);
    assert.match(section(entry, "Try before you block"), /1\. the session's environment and setup tools/, `${tree}: the agent's own tools come first`);
    const step = section(entry, "Setup step for you");
    assert.match(step, /Must the person act outside the repo\?/, `${tree}: only a step outside the repo selects setup-step.md`);
    assert.match(step, /click a dashboard setting/, `${tree}: a dashboard setting is one such step`);
    assert.match(step, /Then load `references\/setup-step\.md` now/, `${tree}: the entry loads setup-step.md at once`);
    assert.match(section(entry, "References"), /\| `references\/setup-step\.md` \| The person must complete a step outside the repo:/, `${tree}: the References row agrees`);
    assert.match(section(entry, "Steps"), /\*\*Before an owner request\*\*, follow `references\/exceptions\.md`/, `${tree}: sending the ask selects exceptions.md`);
    assert.match(setup, /Put this message in the ask/, `${tree}: setup-step.md's message goes out as an ask`);
    assert.match(setup, /For a secret value, follow the `secrets` skill's checklist\./, `${tree}: secrets is loaded only for a secret value`);
  }
  const first = readsIn(join(EXAMPLES, "first.txt"));
  const second = readsIn(join(EXAMPLES, "second.txt"));
  assert.deepEqual(first, ROUTES.first);
  assert.deepEqual(second, ROUTES.second);
  assert.ok(!first.includes(SETUP), "the local repair omits setup-step.md");
  assert.ok(second.includes(SETUP), "the outside step includes setup-step.md");
  assert.deepEqual(second.slice(0, first.length), first, "both routes share the same reads up to where they differ");
});

test("AC-ask-3: each saved route, replayed separately per skill tree, totals the actual UTF-8 sizes with zero unresolved reads", () => {
  for (const tree of TREES) {
    const dir = join(REPO, tree);
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(dir, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.ask, expected(dir, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.ask, `${tree} ${name}: only ask is read`);
      assert.equal(r.skills.ask.unresolved, 0, `${tree} ${name}: zero unresolved reads`);
      assert.equal(total(r.skills.ask), files.reduce((t, f) => t + bytes(dir, f), 0), `${tree} ${name}: total is the sum of file sizes`);
      rows[name] = r.skills.ask;
    }
    assert.equal(rows.first.entryBytes, rows.second.entryBytes, `${tree}: both routes carry the same entry cost`);
    assert.equal(rows.first.referenceBytes, 0, `${tree}: the local repair reads no reference`);
    const diff = total(rows.second) - total(rows.first);
    assert.equal(diff, bytes(dir, SETUP) + bytes(dir, EXCEPTIONS), `${tree}: the outside step adds setup-step.md and exceptions.md`);
    assert.ok(diff > 0, `${tree}: the signed difference is positive`);
  }
});

test("AC-3277-3: the same two tasks select the same ordered relative paths in both mirrors", () => {
  for (const [name, files] of Object.entries(ROUTES)) {
    const log = join(EXAMPLES, `${name}.txt`);
    const per = TREES.map((tree) => selected(join(REPO, tree), log));
    for (const [i, s] of per.entries()) {
      assert.deepEqual(s.missing, [], `${TREES[i]} ${name}: every read resolves`);
      assert.deepEqual(s.paths, files, `${TREES[i]} ${name}: the chosen paths, in order`);
    }
    assert.deepEqual(per[0].paths, per[1].paths, `${name}: both mirrors select the same ordered paths`);
  }
});

test("AC-ask-3 catches: an outside-step route skipping setup-step.md, or counting only the entry file, does not match", () => {
  const dir = tmp("onrails-lean-setup-step-");
  put(dir, "skipped.txt", "$ cat .agents/skills/ask/SKILL.md\n$ cat .agents/skills/ask/references/exceptions.md\n");
  put(dir, "entry-only.txt", "$ cat .agents/skills/ask/SKILL.md\n");
  for (const tree of TREES) {
    const kit = join(REPO, tree);
    const want = expected(kit, ROUTES.second);
    const a = replay(kit, join(dir, "skipped.txt")).skills.ask;
    assert.notDeepEqual(a, want, `${tree}: skipping the conditional read is caught`);
    assert.equal(total(want) - total(a), bytes(kit, SETUP));
    const b = replay(kit, join(dir, "entry-only.txt")).skills.ask;
    assert.notDeepEqual(b, want, `${tree}: counting only the entry file is caught`);
    assert.equal(b.referenceBytes, 0);
  }
});

test("AC-3277-3 catches: a different reference with the same byte count matches the totals but not the paths", () => {
  // A synthetic mirror: the real ask files, plus a decoy reference exactly as long as setup-step.md.
  const mirror = tmp("onrails-lean-setup-mirror-");
  const real = join(REPO, TREES[0]);
  for (const rel of [ENTRY, SETUP, EXCEPTIONS]) {
    put(mirror, rel, "");
    copyFileSync(join(real, rel), join(mirror, rel));
  }
  const decoy = "ask/references/decoy-step.md";
  put(mirror, decoy, "x".repeat(bytes(real, SETUP)));
  assert.equal(bytes(mirror, decoy), bytes(mirror, SETUP), "the decoy has setup-step.md's byte count");
  const logs = tmp("onrails-lean-setup-logs-");
  put(logs, "swapped.txt", `$ cat .agents/skills/${ENTRY}\n$ cat .agents/skills/${decoy}\n$ cat .agents/skills/${EXCEPTIONS}\n`);
  const swapped = join(logs, "swapped.txt");
  const route = join(EXAMPLES, "second.txt");
  assert.deepEqual(replay(mirror, swapped).skills.ask, replay(mirror, route).skills.ask, "the byte counts alone cannot tell them apart");
  assert.notDeepEqual(selected(mirror, swapped).paths, selected(mirror, route).paths, "the path lists do");
  assert.deepEqual(selected(mirror, route).paths, ROUTES.second);
});
