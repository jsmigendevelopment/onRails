// #2566: scripts/lean/orphan-counts.mjs counts servers left running after their task ended, from saved registry data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { InputError, cells, orphanCounts } from "../../scripts/lean/orphan-counts.mjs";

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

// #3974 slice 4: the Compliance cells. Synthetic sample, never real observations: one window holds two snapshots of the
// same live process from a finished task, and the next window has no snapshot.
function cellsFixture() {
  const proc = server("p0001", 101, "ended-task");
  const snap = (at) => ({ at, procs: [proc], live: [{ pid: 101, start: "start-101" }] });
  return {
    windows: { before: { start: T0, end: T1 }, after: { start: T1, end: T2 } },
    tasks: [{ session: "ended-task", endedAt: "2026-12-10T05:00:00Z" }],
    snapshots: [snap("2026-12-10T06:00:00Z"), snap("2026-12-10T18:00:00Z")],
  };
}

test("AC-1220201-4: the same live process in two snapshots is one distinct orphan; the window with no snapshot is unmeasured", () => {
  const r = orphanCounts(cellsFixture());
  assert.deepEqual(r.before, { measured: true, snapshots: 2, live: 1, orphans: 1, owned: 0, unmatched: 0 });
  assert.deepEqual(r.after, { measured: false });
  assert.deepEqual(cells(r), {
    item: "Clean up what you start: distinct orphan processes",
    before: "1 orphan of 1 distinct live, 2 snapshots",
    after: "unmeasured: no snapshot in the window",
    unmatched: { before: 0, after: 0 },
  });

  const file = join(tmp("onrails-lean-orphan-cells-"), "input.json");
  writeFileSync(file, JSON.stringify(cellsFixture()));
  const res = spawnSync(process.execPath, [SCRIPT, "--cells", file], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, [
    "| Item | Before | After |",
    "|---|---|---|",
    "| Clean up what you start: distinct orphan processes | 1 orphan of 1 distinct live, 2 snapshots | unmeasured: no snapshot in the window |",
    "unmatched live processes, not in the cells: before 0, after 0",
    "",
  ].join("\n"));
  for (const leak of ["p0001", "ended-task", "pnpm dev", "start-101", file]) assert.ok(!res.stdout.includes(leak), `"${leak}" leaked`);
  // The default and --json outputs are unchanged by --cells.
  const plain = spawnSync(process.execPath, [SCRIPT, file], { encoding: "utf8" });
  assert.match(plain.stdout, /\| before \| 2 \| 1 \| 1 \| 0 \| 0 \|/);
  const json = spawnSync(process.execPath, [SCRIPT, "--json", file], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(json.stdout), r);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--json", "--cells", file], { encoding: "utf8" }).status, 2);
});

test("cells name a window the input doesn't define, and keep owned and unmatched processes out of the orphan count", () => {
  const input = fixture();
  delete input.windows;
  const c = cells(orphanCounts(input));
  assert.equal(c.before, "unmeasured: no before window in the input");
  assert.equal(c.after, "unmeasured: no after window in the input");
  const after = cells(orphanCounts(fixture()));
  assert.equal(after.after, "1 orphan of 3 distinct live, 1 snapshot");
  assert.deepEqual(after.unmatched, { before: 0, after: 1 });
});
