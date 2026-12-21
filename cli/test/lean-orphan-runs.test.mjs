// Tests for scripts/lean/orphan-runs.mjs (#3011 slice 3): leftover processes on the two release days, from saved
// snapshots and task completions. Inline synthetic fixtures only; no live process is listed or signalled.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { InputError, orphanRuns } from "../../scripts/lean/orphan-runs.mjs";
import { releaseWindows } from "../../scripts/lean/release-days.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/orphan-runs.mjs", import.meta.url));
const COUNTER = fileURLToPath(new URL("../../scripts/lean/orphan-counts.mjs", import.meta.url));
const RELEASE = "2026-12-18T12:00:00Z";

const server = (pid, session) => ({ id: `p${pid}`, pid, start: `s-${pid}`, session, command: "pnpm dev", state: "running" });
const alive = (pid) => ({ pid, start: `s-${pid}` });

/**
 * The worked example: task a's server outlives it (same pid and start in two snapshots before the release), task b's
 * server has stopped, and an empty snapshot exactly at the release. `withRelease: false` drops that last snapshot.
 */
function example({ withRelease = true } = {}) {
  const snapshots = [
    { at: "2026-12-17T22:00:00Z", procs: [server(201, "task-a"), server(202, "task-b")], live: [alive(201)] },
    { at: "2026-12-18T02:00:00Z", procs: [server(201, "task-a")], live: [alive(201)] },
  ];
  if (withRelease) snapshots.push({ at: RELEASE, procs: [], live: [] });
  return {
    release: RELEASE,
    tasks: [{ session: "task-a", endedAt: "2026-12-17T20:00:00Z" }, { session: "task-b", endedAt: "2026-12-17T21:00:00Z" }],
    snapshots,
  };
}

const node = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });

/** orphan-counts.mjs --json on the same snapshots and tasks with the release windows. */
function existing(input) {
  const { windows } = releaseWindows({ release: input.release });
  const dir = tmp("onrails-lean-orphan-runs-");
  put(dir, "counts.json", JSON.stringify({ windows, snapshots: input.snapshots, tasks: input.tasks }));
  const res = node(COUNTER, "--json", join(dir, "counts.json"));
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
}

test("AC-12191003-1: the leftover counts once before, the release snapshot is a measured zero after", () => {
  const input = example();
  const result = orphanRuns(input);
  assert.deepEqual(result.before.counts, { measured: true, snapshots: 2, live: 1, orphans: 1, owned: 0, unmatched: 0 });
  assert.deepEqual(result.after.counts, { measured: true, snapshots: 1, live: 0, orphans: 0, owned: 0, unmatched: 0 });
  assert.deepEqual(result.before.tasks, { ended: 2, leftover: 1, clean: 1, unobserved: 0 });
  assert.deepEqual(result.after.tasks, { ended: 0, leftover: 0, clean: 0, unobserved: 0 });
  assert.equal(result.before.end, "2026-12-18T12:00:00.000Z");
  assert.equal(result.after.start, "2026-12-18T12:00:00.000Z");
  assert.deepEqual(result.missing, []);
  assert.equal(result.comparison, "complete");
  const counts = existing(input);
  assert.deepEqual(result.before.counts, counts.before, "before matches orphan-counts.mjs");
  assert.deepEqual(result.after.counts, counts.after, "after matches orphan-counts.mjs");
});

test("AC-12191003-1: a task with a leftover, a clean completion and an absent observation", () => {
  const input = example();
  // Task c ends after the release snapshot, and no later snapshot exists: its completion is unobserved, not clean.
  input.tasks.push({ session: "task-c", endedAt: "2026-12-18T13:00:00Z" });
  const result = orphanRuns(input);
  assert.deepEqual(result.before.tasks, { ended: 2, leftover: 1, clean: 1, unobserved: 0 });
  assert.deepEqual(result.after.tasks, { ended: 1, leftover: 0, clean: 0, unobserved: 1 });
  assert.deepEqual(result.missing, ["task 3: no snapshot on the after day at or after its end, so its leftovers are unmeasured"]);
  assert.equal(result.comparison, "incomplete");
});

test("a snapshot one millisecond before the release stays in the before day", () => {
  const input = example();
  input.snapshots[2] = { at: "2026-12-18T11:59:59.999Z", procs: [server(201, "task-a")], live: [alive(201)] };
  const result = orphanRuns(input);
  assert.equal(result.before.counts.snapshots, 3);
  assert.equal(result.before.counts.orphans, 1, "the same pid and start still count once");
  assert.deepEqual(result.after.counts, { measured: false });
});

test("a running task and one that ended on neither day are kept apart", () => {
  const input = example();
  input.tasks.push({ session: "task-d", endedAt: null }, { session: "task-e", endedAt: "2026-12-10T00:00:00Z" });
  const result = orphanRuns(input);
  assert.equal(result.running, 1);
  assert.equal(result.outside, 1);
  assert.equal(result.before.tasks.ended + result.after.tasks.ended, 2);
});

test("AC-12191003-2: without the release snapshot the after day is unmeasured, never zero", () => {
  const input = example({ withRelease: false });
  const result = orphanRuns(input);
  assert.deepEqual(result.after.counts, { measured: false });
  assert.deepEqual(existing(input).after, { measured: false }, "orphan-counts.mjs agrees");
  assert.deepEqual(result.missing, ["after: no snapshot in this day, so its leftovers are unmeasured"]);
  assert.equal(result.comparison, "incomplete");
});

test("AC-12191003-2: a missing release or task list is refused, not read as clean", () => {
  const noRelease = example();
  delete noRelease.release;
  assert.throws(() => orphanRuns(noRelease), /release: missing/);
  const noTasks = example();
  delete noTasks.tasks;
  assert.throws(() => orphanRuns(noTasks), InputError);
  const windows = { ...example(), windows: {} };
  assert.throws(() => orphanRuns(windows), /windows: not accepted/);
});

test("the CLI prints the worked example with counts only", () => {
  const dir = tmp("onrails-lean-orphan-runs-");
  put(dir, "full.json", JSON.stringify(example()));
  put(dir, "short.json", JSON.stringify(example({ withRelease: false })));
  const full = node(SCRIPT, join(dir, "full.json"));
  assert.equal(full.status, 0, full.stderr);
  assert.equal(full.stdout, [
    "Leftover processes around the release 2026-12-18T12:00:00.000Z (counts only).",
    "before [2026-12-17T12:00:00.000Z, 2026-12-18T12:00:00.000Z): 2 snapshots, 1 live (1 orphans, 0 owned, 0 unmatched); tasks ended 2 (1 leftover, 1 clean, 0 unobserved)",
    "after [2026-12-18T12:00:00.000Z, 2026-12-19T12:00:00.000Z): 1 snapshots, 0 live (0 orphans, 0 owned, 0 unmatched); tasks ended 0 (0 leftover, 0 clean, 0 unobserved)",
    "tasks running: 0; ended outside both days: 0",
    "comparison: complete",
    "",
  ].join("\n"));
  const short = node(SCRIPT, join(dir, "short.json"));
  assert.equal(short.status, 0, short.stderr);
  assert.match(short.stdout, /^after \[[^\n]*\): unmeasured;/m);
  assert.match(short.stdout, /missing evidence: after: no snapshot in this day/);
  assert.match(short.stdout, /comparison: incomplete\n$/);
  for (const leak of ["task-a", "p201", "s-201", "pnpm dev", dir]) {
    assert.ok(!full.stdout.includes(leak) && !short.stdout.includes(leak), `"${leak}" leaked`);
  }
  const bad = node(SCRIPT, join(dir, "absent.json"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /input file not found/);
});
