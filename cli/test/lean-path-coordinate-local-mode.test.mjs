// #3106 slice 3 (M1): two saved coordinator routes through coordinate/references/local-mode.md, replayed with the existing
// reference-cost.mjs reader against each skill tree. Synthetic plain loop logs only: no scenario runs and no model is called.
//
// Both routes start at the real skill entry, a loop coordinator (its brief starts "You're the loop"), and follow the
// current instructions up to the point where the two cases part:
//   coordinate/SKILL.md                     the skill entry ("You're the loop" brief → "Start").
//   coordinate/references/timers.md         Start step 1: arm the one sweep timer.
//   coordinate/references/local-mode.md     Start step 2, "Pick the mode": no remote, or a rate-limited API, sends
//                                           the loop here. The reference this slice traces.
//   coordinate/references/rules.md          Start step 2: read once per session.
//   coordinate/references/github-budget.md  Start step 2: read once per session, with or without a remote.
// first.txt, no remote (`git remote` prints nothing): local-mode.md's "No remote" case. Issues are files in docs/issues/
//   whose format local-mode.md step 1 gives inline, and merges are local, so the case selects no further file.
// second.txt, the GitHub budget is exhausted (`remaining` is 0, or a rate-limit 403 or 429): local-mode.md's
//   "Low or exhausted API", "Rate-limited" bullet says to report it "as [blocked tools and rate limits]
//   (../../ask/references/agent-rules.md#blocked-tools-and-rate-limits) says", which adds one read:
//   ask/references/agent-rules.md          the ℹ️ FYI with the reset time.
// Not in either route: coordinate/board.md (the sweep cache path), read at step 10 of every sweep in both cases and
// outside the reader's inventory (it prices only SKILL.md and references/**), so it would add no priced read.
// The five reads up to github-budget.md are shared by both routes; the test prints that shared cost beside each route's own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/coordinate-local-mode");
const TREES = [".agents/skills", ".claude/skills"];
const TRACED = "coordinate/references/local-mode.md";

const SHARED = [
  ["coordinate/SKILL.md", "skill entry"],
  ["coordinate/references/timers.md", "Start step 1"],
  [TRACED, "Start step 2, pick the mode"],
  ["coordinate/references/rules.md", "Start step 2"],
  ["coordinate/references/github-budget.md", "Start step 2"],
];
const ROUTES = {
  "first.txt": SHARED,
  "second.txt": [...SHARED, ["ask/references/agent-rules.md", "local-mode.md, Rate-limited"]],
};

// The source lines that select each file: the task-specific choice is checked against the kit text, not assumed.
const SOURCE = {
  "coordinate/SKILL.md": [
    "Your brief starts with \"You're the loop\"",
    "plus the supervisor on Full (`references/timers.md`)",
    "2. **Pick the mode.** No remote, a remote that isn't GitHub, or a rate-limited API: `references/local-mode.md`.",
    "Read `references/rules.md` and `references/github-budget.md` once per session.",
    "| `references/local-mode.md` | No remote, a remote that isn't GitHub, or GitHub's API is rate-limited or under 20% left. |",
  ],
  [TRACED]: [
    "| **No remote** | `git remote` prints nothing | files in `docs/issues/` | locally, on main |",
    "| **Push, no API: rate-limited** | GitHub's `resources.core` or `resources.graphql` `remaining` is 0",
    "Status: ready | in-progress | blocked | done",
    "report it as [blocked tools and rate limits](../../ask/references/agent-rules.md#blocked-tools-and-rate-limits) says: an ℹ️ FYI with that reset time.",
  ],
  "ask/references/agent-rules.md": ["## Blocked tools and rate limits"],
};

const SKILL_PATH = /skills\/([A-Za-z0-9_-]+\/[A-Za-z0-9_./-]+)/;
/** The files a saved route reads, in order, as "<skill>/<file>". */
const routeFiles = (text) => text.split(/\r?\n/).filter(Boolean).map((line) => SKILL_PATH.exec(line)?.[1]);

const replay = (tree, ...logs) => {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), ...logs], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

/** What the reader must report for `files`, priced from independent `statSync` sizes in `tree`. */
function expected(tree, files) {
  const skills = {};
  for (const f of files) {
    const [skill] = f.split("/");
    const row = (skills[skill] ??= { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0 });
    const size = statSync(join(REPO, tree, f)).size;
    if (f.endsWith("/SKILL.md")) { row.entryReads += 1; row.entryBytes += size; } else { row.referenceReads += 1; row.referenceBytes += size; }
  }
  return skills;
}

/** Problems between a replay and the expected reads; empty when the route accounts for every read. */
function problems(report, want) {
  const out = [];
  for (const [skill, row] of Object.entries(report.skills)) {
    const w = want[skill] ?? { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0 };
    for (const k of Object.keys(w)) if (row[k] !== w[k]) out.push(`${skill}.${k}: ${row[k]} != ${w[k]}`);
  }
  if (report.totals.unresolved !== 0) out.push(`unresolved: ${report.totals.unresolved}`);
  return out;
}

const bytes = (tree, files) => files.reduce((t, f) => t + statSync(join(REPO, tree, f)).size, 0);

test("AC-12-3: each saved route reads exactly the files its steps select, in order", () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    assert.deepEqual(routeFiles(readFileSync(join(EXAMPLES, name), "utf8")), route.map(([f]) => f), name);
  }
});

test("AC-12-3: the kit text selects each file of both routes", () => {
  for (const tree of TREES) {
    for (const [file, lines] of Object.entries(SOURCE)) {
      const text = readFileSync(join(REPO, tree, file), "utf8");
      for (const line of lines) assert.ok(text.includes(line), `${tree}/${file} no longer says: ${line}`);
    }
  }
});

test("AC-12-3: each route replayed separately per skill tree accounts for its entry and reference reads, zero unresolved", () => {
  for (const tree of TREES) {
    const shared = bytes(tree, SHARED.map(([f]) => f));
    for (const [name, route] of Object.entries(ROUTES)) {
      const files = route.map(([f]) => f);
      const report = replay(tree, join(EXAMPLES, name));
      assert.equal(report.files, 1);
      assert.deepEqual(problems(report, expected(tree, files)), [], `${tree} ${name}`);
      assert.equal(report.totals.entryBytes + report.totals.referenceBytes, bytes(tree, files));
      assert.equal(report.skills.coordinate.referenceBytes, bytes(tree, files.filter((f) => f.startsWith("coordinate/references/"))));
      process.stdout.write(`${tree} ${name}:${report.totals.entryReads} entry reads ${report.totals.entryBytes} B, `
        + `${report.totals.referenceReads} reference reads ${report.totals.referenceBytes} B, shared ${shared} B, `
        + `route-only ${bytes(tree, files) - shared} B\n`);
    }
  }
});

test("AC-12-3: no remote costs only the shared reads; the exhausted budget adds agent-rules.md", () => {
  for (const tree of TREES) {
    const first = replay(tree, join(EXAMPLES, "first.txt"));
    const second = replay(tree, join(EXAMPLES, "second.txt"));
    const shared = bytes(tree, SHARED.map(([f]) => f));
    assert.equal(first.totals.entryBytes + first.totals.referenceBytes, shared);
    assert.equal(first.skills.ask.referenceReads, 0);
    assert.equal(second.skills.ask.referenceReads, 1);
    assert.equal(second.totals.entryBytes + second.totals.referenceBytes - shared, statSync(join(REPO, tree, "ask/references/agent-rules.md")).size);
    assert.deepEqual(first.skills.coordinate, second.skills.coordinate);
  }
});

test("AC-12-3 catches: a route that omits local-mode.md, or charges its bytes as another entry read", () => {
  const tree = TREES[0];
  const files = ROUTES["second.txt"].map(([f]) => f);
  const want = expected(tree, files);
  const size = statSync(join(REPO, tree, TRACED)).size;
  const dir = tmp("onrails-lean-local-mode-");
  const lines = readFileSync(join(EXAMPLES, "second.txt"), "utf8").split("\n").filter((l) => !l.endsWith("/local-mode.md"));
  put(dir, "omitted.txt", lines.join("\n"));
  const omitted = replay(tree, join(dir, "omitted.txt"));
  assert.deepEqual(problems(omitted, want), [`coordinate.referenceReads: 3 != 4`, `coordinate.referenceBytes: ${want.coordinate.referenceBytes - size} != ${want.coordinate.referenceBytes}`]);
  const full = replay(tree, join(EXAMPLES, "second.txt"));
  const moved = structuredClone(full);
  moved.skills.coordinate.referenceReads -= 1;
  moved.skills.coordinate.referenceBytes -= size;
  moved.skills.coordinate.entryReads += 1;
  moved.skills.coordinate.entryBytes += size;
  assert.deepEqual(problems(full, want), []);
  assert.equal(problems(moved, want).length, 4);
});
