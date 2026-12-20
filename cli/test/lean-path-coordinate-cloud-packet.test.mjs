// #3106 slice 1 (M1): two saved coordinator routes through coordinate/references/cloud-packet.md, replayed with the
// existing reference-cost.mjs reader against each skill tree. Synthetic plain loop logs only: no scenario runs and no
// model is called.
//
// Both routes start at the real skill entry, a loop coordinator on an existing GitHub app (no `[accounts]` in the
// profile, not a new app) picking one unclaimed ready issue, and follow the current instructions:
//   coordinate/SKILL.md                    the skill entry ("You're the loop" brief → "Start").
//   coordinate/references/timers.md        Start step 1: arm the one sweep timer.
//   coordinate/references/rules.md         Start step 2: read once per session.
//   coordinate/references/github-budget.md Start step 2: read once per session.
//   coordinate/references/sweep-start.md   Loop steps 0 and 1, every sweep.
//   coordinate/references/dispatch.md      Loop step 2, "Pick work".
// first.txt, a local builder: it runs in a worktree on this machine and reads the library itself, so dispatch.md's
//   step 2 bullet "Dispatching a cloud job? Load cloud-packet.md first" does not apply. Step 3 claims the issue and
//   step 4 starts the builder, which adds two reads selected by dispatch.md step 4:
//   routing/SKILL.md                       "the model and effort from the `routing` table".
//   ask/references/handoffs.md             "Every brief is a handoff (`../ask/references/handoffs.md`)".
// second.txt, a remote (cloud) builder: it has no library, so dispatch.md step 2 (and SKILL.md loop step 2) load
//   coordinate/references/cloud-packet.md right after dispatch.md. Its packet comes from a script
//   (`research-lookup.mjs packet`), not another file read, and it ends "Then return to step 2", so the route then
//   follows the same step 3 claim and step 4 start, with the same two reads as first.txt.
// Every read except cloud-packet.md is shared by both routes; the test prints that shared cost beside each route's own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/coordinate-cloud-packet");
const TREES = [".agents/skills", ".claude/skills"];
const PACKET = "coordinate/references/cloud-packet.md";

const START = [
  ["coordinate/SKILL.md", "skill entry"],
  ["coordinate/references/timers.md", "Start step 1"],
  ["coordinate/references/rules.md", "Start step 2"],
  ["coordinate/references/github-budget.md", "Start step 2"],
  ["coordinate/references/sweep-start.md", "loop steps 0 and 1"],
  ["coordinate/references/dispatch.md", "loop step 2"],
];
const LAUNCH = [["routing/SKILL.md", "dispatch.md step 4"], ["ask/references/handoffs.md", "dispatch.md step 4"]];
const SHARED = [...START, ...LAUNCH];
const ROUTES = {
  "first.txt": SHARED,
  "second.txt": [...START, [PACKET, "dispatch.md step 2, cloud job"], ...LAUNCH],
};

// The source lines that select each file: the task-specific choice is checked against the kit text, not assumed.
const SOURCE = {
  "coordinate/SKILL.md": [
    "plus the supervisor on Full (`references/timers.md`)",
    "Read `references/rules.md` and `references/github-budget.md` once per session.",
    "`references/sweep-start.md`): begin every sweep",
    "2. **Pick work** (`references/dispatch.md`)",
    "**Dispatching a cloud job?** Load `references/cloud-packet.md` first",
    "| `references/cloud-packet.md` | Step 2: dispatching a cloud job. Its brief needs a decision packet. |",
  ],
  "coordinate/references/dispatch.md": [
    "**Dispatching a cloud job?** Load [cloud-packet.md](cloud-packet.md) first",
    "3. **Claim it.**",
    "with the model and effort from the `routing` table",
    "**Every brief is a handoff** (`../ask/references/handoffs.md`)",
  ],
  [PACKET]: [
    "A cloud job has no library",
    "`node .agents/skills/research/scripts/research-lookup.mjs packet",
    "Then return to step 2.",
  ],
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
  for (const skill of new Set([...Object.keys(report.skills), ...Object.keys(want)])) {
    const row = report.skills[skill] ?? { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0 };
    const w = want[skill] ?? { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0 };
    for (const k of Object.keys(w)) if ((row[k] ?? 0) !== w[k]) out.push(`${skill}.${k}: ${row[k] ?? 0} != ${w[k]}`);
  }
  if (report.totals.unresolved !== 0) out.push(`unresolved: ${report.totals.unresolved}`);
  return out;
}

const bytes = (tree, files) => files.reduce((t, f) => t + statSync(join(REPO, tree, f)).size, 0);

test("AC-12-1: each saved route reads exactly the files its steps select, in order", () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    assert.deepEqual(routeFiles(readFileSync(join(EXAMPLES, name), "utf8")), route.map(([f]) => f), name);
  }
});

test("AC-12-1: the kit text selects each file of both routes", () => {
  for (const tree of TREES) {
    for (const [file, lines] of Object.entries(SOURCE)) {
      const text = readFileSync(join(REPO, tree, file), "utf8");
      for (const line of lines) assert.ok(text.includes(line), `${tree}/${file} no longer says: ${line}`);
    }
  }
});

test("AC-12-1: each route replayed separately per skill tree accounts for its entry and reference reads, zero unresolved", () => {
  for (const tree of TREES) {
    const shared = bytes(tree, SHARED.map(([f]) => f));
    for (const [name, route] of Object.entries(ROUTES)) {
      const files = route.map(([f]) => f);
      const report = replay(tree, join(EXAMPLES, name));
      assert.equal(report.files, 1);
      assert.deepEqual(problems(report, expected(tree, files)), [], `${tree} ${name}`);
      assert.equal(report.totals.entryBytes + report.totals.referenceBytes, bytes(tree, files));
      assert.equal(report.skills.coordinate.referenceBytes, bytes(tree, files.filter((f) => f.startsWith("coordinate/references/"))));
      process.stdout.write(`${tree} ${name}: ${report.totals.entryReads} entry reads ${report.totals.entryBytes} B, `
        + `${report.totals.referenceReads} reference reads ${report.totals.referenceBytes} B, shared ${shared} B, `
        + `route-only ${bytes(tree, files) - shared} B\n`);
    }
  }
});

test("AC-12-1: the cloud route costs the local route plus cloud-packet.md, charged as one coordinate reference read", () => {
  for (const tree of TREES) {
    const first = replay(tree, join(EXAMPLES, "first.txt"));
    const second = replay(tree, join(EXAMPLES, "second.txt"));
    const size = statSync(join(REPO, tree, PACKET)).size;
    assert.equal(first.totals.entryBytes + first.totals.referenceBytes, bytes(tree, SHARED.map(([f]) => f)));
    assert.equal(second.totals.entryReads, first.totals.entryReads);
    assert.equal(second.totals.entryBytes, first.totals.entryBytes);
    assert.equal(second.totals.referenceReads, first.totals.referenceReads + 1);
    assert.equal(second.totals.referenceBytes, first.totals.referenceBytes + size);
    assert.equal(second.skills.coordinate.referenceReads, first.skills.coordinate.referenceReads + 1);
    assert.equal(first.skills.routing.entryReads + second.skills.routing.entryReads, 2);
    assert.equal(first.skills.ask.referenceReads + second.skills.ask.referenceReads, 2);
  }
});

test("AC-12-1 catches: a cloud route that omits cloud-packet.md, or charges its bytes as another entry read", () => {
  const tree = TREES[0];
  const files = ROUTES["second.txt"].map(([f]) => f);
  const want = expected(tree, files);
  const size = statSync(join(REPO, tree, PACKET)).size;
  const dir = tmp("onrails-lean-cloud-packet-");
  const lines = readFileSync(join(EXAMPLES, "second.txt"), "utf8").split("\n").filter((l) => !l.endsWith("/cloud-packet.md"));
  put(dir, "omitted.txt", lines.join("\n"));
  const omitted = replay(tree, join(dir, "omitted.txt"));
  assert.deepEqual(problems(omitted, want), [
    `coordinate.referenceReads: 5 != 6`,
    `coordinate.referenceBytes: ${want.coordinate.referenceBytes - size} != ${want.coordinate.referenceBytes}`,
  ]);
  const full = replay(tree, join(EXAMPLES, "second.txt"));
  const moved = structuredClone(full);
  moved.skills.coordinate.referenceReads -= 1;
  moved.skills.coordinate.referenceBytes -= size;
  moved.skills.coordinate.entryReads += 1;
  moved.skills.coordinate.entryBytes += size;
  assert.deepEqual(problems(full, want), []);
  assert.equal(problems(moved, want).length, 4);
});
