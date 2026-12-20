// #3106 slice 5 (M1): two saved coordinator routes through coordinate/references/sweep-end.md, replayed with the existing
// reference-cost.mjs reader against each skill tree. Synthetic plain loop logs only: no scenario runs and no model is called.
//
// Both routes start at the real skill entry, a loop coordinator below Full on an existing GitHub app with no pull request
// open and nothing ready to start, so loop steps 3 to 9 select nothing. They follow the current instructions:
//   coordinate/SKILL.md                    the skill entry ("You're the loop" brief → "Start").
//   coordinate/references/timers.md        Start step 1: arm the one sweep timer.
//   coordinate/references/rules.md         Start step 2: read once per session.
//   coordinate/references/github-budget.md Start step 2: read once per session.
//   coordinate/references/sweep-start.md   Loop steps 0 and 1, every sweep.
//   coordinate/references/dispatch.md      Loop step 2, "Pick work": the queue is empty, nothing is claimed or started.
//   coordinate/references/sweep-end.md     Loop step 10, every sweep: the reference this slice traces.
//   coordinate/references/insights.md      sweep-end.md's "weekly report. Follow “Weekly report” in `insights.md`".
// first.txt, a quiet sweep: no jobs remain. The orphan check lists nothing, so nothing goes through `ask`, and the timer
//   bullet's "None left" branch stops the timer and the supervisor with timers.md, already read at Start.
// second.txt, the sweep has an outstanding handoff: a `Handoff ·` record past its "check by" time with no `Got it ·`
//   receipt. sweep-end.md's orphan check makes it "a ⏳ decision through `ask`", which adds two reads:
//   ask/SKILL.md                           sweep-end.md, orphan check: "a ⏳ decision through `ask`".
//   ask/references/handoffs.md             ask/SKILL.md, "Handoffs": "both sides' steps are in `references/handoffs.md`";
//                                          its step 3 "At the follow-up" turns "no receipt" into that ⏳ decision.
//   The reply still awaited is work left, so the timer bullet arms the next sweep, again with timers.md only.
// The eight coordinate reads are shared by both routes; the test prints that shared cost beside each route's own.
// sweep-end.md also points at coordinate/board.md (the render and the exact commands). It is neither an entry nor a file
// under references/, so the reader's inventory leaves it out: the routes don't log it, and the last test pins that boundary.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/coordinate-sweep-end");
const TREES = [".agents/skills", ".claude/skills"];

const BEFORE = [
  ["coordinate/SKILL.md", "skill entry"],
  ["coordinate/references/timers.md", "Start step 1"],
  ["coordinate/references/rules.md", "Start step 2"],
  ["coordinate/references/github-budget.md", "Start step 2"],
  ["coordinate/references/sweep-start.md", "loop steps 0 and 1"],
  ["coordinate/references/dispatch.md", "loop step 2"],
  ["coordinate/references/sweep-end.md", "loop step 10"],
];
const WEEKLY = ["coordinate/references/insights.md", "sweep-end.md weekly report"];
const HANDOFF = [["ask/SKILL.md", "sweep-end.md orphan check"], ["ask/references/handoffs.md", "ask/SKILL.md Handoffs"]];
const SHARED = [...BEFORE, WEEKLY];
const ROUTES = {
  "first.txt": SHARED,
  "second.txt": [...BEFORE, ...HANDOFF, WEEKLY],
};

// The source lines that select each file: the task-specific choice is checked against the kit text, not assumed.
const SOURCE = {
  "coordinate/SKILL.md": [
    "plus the supervisor on Full (`references/timers.md`)",
    "Read `references/rules.md` and `references/github-budget.md` once per session.",
    "`references/sweep-start.md`): begin every sweep",
    "2. **Pick work** (`references/dispatch.md`)",
    "10. **End of sweep** (`references/sweep-end.md`)",
    "| `references/sweep-end.md` | Loop step 10, every sweep. |",
  ],
  "coordinate/references/sweep-end.md": [
    "each record with no `Got it ·` receipt once past its \"check by\" time",
    "Each one not yet on \"Waiting on you\" is a ⏳ decision through `ask`",
    "Follow “Weekly report” in `insights.md`.",
    "Work left means ready, in-flight, parked or gate issues, or a reply still awaited.",
    "None left: stop the timer and the supervisor",
    "`board.md` in this folder has the exact commands.",
  ],
  "coordinate/references/insights.md": ["## Weekly report"],
  "ask/SKILL.md": ["The format and both sides' steps are in `references/handoffs.md`."],
  "ask/references/handoffs.md": [
    "3. **At the follow-up,** read the record.",
    "Anything else (no receipt, no result, no record) is a ⏳ decision through `ask`",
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

const ZERO = () => ({ entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0 });

/** What the reader must report for `files`, priced from independent `statSync` sizes in `tree`. */
function expected(tree, files) {
  const skills = {};
  for (const f of files) {
    const [skill] = f.split("/");
    const row = (skills[skill] ??= ZERO());
    const size = statSync(join(REPO, tree, f)).size;
    if (f.endsWith("/SKILL.md")) { row.entryReads += 1; row.entryBytes += size; } else { row.referenceReads += 1; row.referenceBytes += size; }
  }
  return skills;
}

/** Problems between a replay and the expected reads; empty when the route accounts for every read. */
function problems(report, want) {
  const out = [];
  for (const [skill, row] of Object.entries(report.skills)) {
    const w = want[skill] ?? ZERO();
    for (const k of Object.keys(w)) if (row[k] !== w[k]) out.push(`${skill}.${k}: ${row[k]} != ${w[k]}`);
  }
  if (report.totals.unresolved !== 0) out.push(`unresolved: ${report.totals.unresolved}`);
  return out;
}

const bytes = (tree, files) => files.reduce((t, f) => t + statSync(join(REPO, tree, f)).size, 0);

test("AC-12-5: each saved route reads exactly the files its steps select, in order", () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    assert.deepEqual(routeFiles(readFileSync(join(EXAMPLES, name), "utf8")), route.map(([f]) => f), name);
  }
});

test("AC-12-5: the kit text selects each file of both routes", () => {
  for (const tree of TREES) {
    for (const [file, lines] of Object.entries(SOURCE)) {
      const text = readFileSync(join(REPO, tree, file), "utf8");
      for (const line of lines) assert.ok(text.includes(line), `${tree}/${file} no longer says: ${line}`);
    }
  }
});

test("AC-12-5: each route replayed separately per skill tree accounts for its entry and reference reads, zero unresolved", () => {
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

test("AC-12-5: the quiet sweep is the shared cost; the pending handoff adds only the ask entry and handoffs.md", () => {
  for (const tree of TREES) {
    const first = replay(tree, join(EXAMPLES, "first.txt"));
    const second = replay(tree, join(EXAMPLES, "second.txt"));
    assert.equal(first.totals.entryBytes + first.totals.referenceBytes, bytes(tree, SHARED.map(([f]) => f)));
    assert.equal(first.skills.ask.entryReads + first.skills.ask.referenceReads, 0);
    assert.deepEqual(first.skills.coordinate, second.skills.coordinate);
    assert.equal(second.skills.ask.entryReads, 1);
    assert.equal(second.skills.ask.referenceReads, 1);
    assert.equal(second.totals.entryBytes + second.totals.referenceBytes - (first.totals.entryBytes + first.totals.referenceBytes),
      bytes(tree, HANDOFF.map(([f]) => f)));
  }
});

test("AC-12-5 catches: a route that omits sweep-end.md, or charges its bytes as another entry read", () => {
  const tree = TREES[0];
  const files = ROUTES["second.txt"].map(([f]) => f);
  const want = expected(tree, files);
  const size = statSync(join(REPO, tree, "coordinate/references/sweep-end.md")).size;
  const dir = tmp("onrails-lean-sweep-end-");
  const lines = readFileSync(join(EXAMPLES, "second.txt"), "utf8").split("\n").filter((l) => !l.endsWith("/sweep-end.md"));
  put(dir, "omitted.txt", lines.join("\n"));
  const omitted = replay(tree, join(dir, "omitted.txt"));
  assert.deepEqual(problems(omitted, want), [
    `coordinate.referenceReads: ${want.coordinate.referenceReads - 1} != ${want.coordinate.referenceReads}`,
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

test("AC-12-5: coordinate/board.md sits outside the reader's inventory, so leaving it out of the routes hides no priced read", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-lean-sweep-end-board-");
    put(dir, "board.txt", `$ cat ${tree}/coordinate/board.md\n`);
    const report = replay(tree, join(dir, "board.txt"));
    assert.equal(report.totals.entryReads + report.totals.referenceReads + report.totals.unresolved, 0, tree);
  }
});
