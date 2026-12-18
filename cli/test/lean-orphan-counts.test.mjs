// #2566: scripts/lean/orphan-counts.mjs counts servers left running after their task ended, from saved registry data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { InputError, orphanCounts } from "../../scripts/lean/orphan-counts.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/orphan-counts.mjs", import.meta.url));
const T0 = "2026-12-10T00:00:00Z";
const T1 = "2026-12-11T00:00:00Z";
const T2 = "2026-12-12T00:00:00Z";
const AT = "2026-12-11T06:00:00Z";

const server = (id, pid, session) => ({ id, pid, start: `start-${pid}`, session, command: "pnpm dev", state: "running" });

/** Ended task with a live server, active task with a live server, a stopped server, and a reused pid. */
function fixture() {
  return {
    windows: { before: { start: T0, end: T1 }, after: { start: T1, end: T2 } },
    tasks: [{ session: "ended-task", endedAt: "2026-12-11T05:00:00Z" }, { session: "active-task", endedAt: null }],
    snapshots: [{
      at: AT,
      procs: [
        server("p0001", 101, "ended-task"),
        server("p0002", 102, "active-task"),
        server("p0003", 103, "ended-task"),
        server("p0004", 104, "ended-task"),
        server("p0005", 105, "unknown-task"),
      ],
      // 103 has stopped; 104's pid now belongs to another process (a different start time).
      live: [{ pid: 101, start: "start-101" }, { pid: 102, start: "start-102" }, { pid: 104, start: "other" }, { pid: 105, start: "start-105" }],
    }],
  };
}

test("AC-2566-1: only the ended task's live server is an orphan", () => {
  const { after } = orphanCounts(fixture());
  assert.deepEqual(after, { measured: true, snapshots: 1, live: 3, orphans: 1, owned: 1, unmatched: 1 });
  assert.notEqual(after.orphans, after.live, "a blind live-process count would report every live server");
});

test("a window with no snapshot is unmeasured, never zero", () => {
  assert.deepEqual(orphanCounts(fixture()).before, { measured: false });
});

test("a record seen in many snapshots counts once, as an orphan once its task has ended", () => {
  const input = fixture();
  const early = { ...input.snapshots[0], at: "2026-12-11T04:00:00Z" };
  input.snapshots.unshift(early);
  assert.deepEqual(orphanCounts(input).after, { measured: true, snapshots: 2, live: 3, orphans: 1, owned: 1, unmatched: 1 });
});

test("without windows, every snapshot is one window", () => {
  const input = fixture();
  delete input.windows;
  assert.equal(orphanCounts(input).all.orphans, 1);
});

test("bad input is refused", () => {
  assert.throws(() => orphanCounts({ snapshots: [] }), InputError);
  const twice = fixture();
  twice.tasks.push({ session: "ended-task", endedAt: null });
  assert.throws(() => orphanCounts(twice), /listed twice/);
  const local = fixture();
  local.snapshots[0].at = "2026-12-11 06:00";
  assert.throws(() => orphanCounts(local), /ISO UTC/);
});

test("the report holds counts only and the input file is left as it was", () => {
  const file = join(tmp("onrails-lean-orphans-"), "input.json");
  const text = JSON.stringify(fixture());
  writeFileSync(file, text);
  const res = spawnSync(process.execPath, [SCRIPT, file], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /\| after \| 1 \| 3 \| 1 \| 1 \| 1 \|/);
  assert.match(res.stdout, /\| before \| unmeasured \|/);
  for (const leak of ["p0001", "ended-task", "pnpm dev", "start-101", file]) assert.ok(!res.stdout.includes(leak), `"${leak}" leaked`);
  assert.equal(readFileSync(file, "utf8"), text);
  const bad = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
  assert.equal(bad.status, 2);
});
