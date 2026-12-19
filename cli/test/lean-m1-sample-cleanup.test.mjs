// Tests for scripts/lean/sample-cleanup.mjs (#3102 slice 2): cleanup observations combined across disjoint machines.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { InputError, sampleCleanup } from "../../scripts/lean/sample-cleanup.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/sample-cleanup.mjs", import.meta.url));
const window = (snapshots, orphans, owned, unmatched) =>
  ({ measured: true, snapshots, live: orphans + owned + unmatched, orphans, owned, unmatched });
const UNMEASURED = { measured: false };

/** AC-12-2 example: machine A has one leftover process, machine B two, machine C no snapshot in the window. */
const A = { before: window(2, 1, 1, 0), after: window(1, 0, 2, 1) };
const B = { before: window(1, 2, 0, 3), after: UNMEASURED };
const C = { before: UNMEASURED, after: UNMEASURED };

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
function files(prefix, machines) {
  const dir = tmp(prefix);
  return machines.map((m, i) => { put(dir, `machine-${i}.json`, JSON.stringify(m)); return join(dir, `machine-${i}.json`); });
}

test("AC-12-2: one and two leftover processes total three, unmatched kept apart, the snapshotless machine unmeasured", () => {
  const paths = files("onrails-lean-sample-cleanup-", [A, B, C]);
  const out = run("--json", ...paths);
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.deepEqual(r, {
    reader: "orphan-counts",
    rule: "Clean up what you start",
    machines: 3,
    windows: {
      before: { measured: true, machines: { measured: 2, unmeasured: 1 }, snapshots: 3, live: 7, orphans: 3, owned: 1, unmatched: 3 },
      after: { measured: true, machines: { measured: 1, unmeasured: 2 }, snapshots: 1, live: 3, orphans: 0, owned: 2, unmatched: 1 },
    },
  });
  // Aggregates only: no file names or paths in the output.
  for (const p of paths) assert.ok(!out.stdout.includes(p) && !out.stdout.includes("machine-"));
  const table = run(...paths);
  assert.equal(table.status, 0, table.stderr);
  assert.match(table.stdout, /\| before \| 2 of 3 \| 3 \| 7 \| 3 \| 1 \| 3 \|/);
  assert.match(table.stdout, /\| after \| 1 of 3 \| 1 \| 3 \| 0 \| 2 \| 1 \|/);
});

test("contrast: only unmeasured machines give no totals and exit 1, never a zero-orphan success", () => {
  const out = run("--json", ...files("onrails-lean-sample-cleanup-none-", [C, { all: UNMEASURED }]));
  assert.equal(out.status, 1);
  assert.deepEqual(JSON.parse(out.stdout).windows, {
    before: { measured: false, machines: { measured: 0, unmeasured: 2 } },
    after: { measured: false, machines: { measured: 0, unmeasured: 2 } },
    all: { measured: false, machines: { measured: 0, unmeasured: 2 } },
  });
});

test("contrast: a measured zero is an observation, unlike a missing window", () => {
  const r = sampleCleanup([{ before: window(1, 0, 0, 0) }, { after: window(1, 1, 0, 0) }]);
  assert.deepEqual(r.windows.before, { measured: true, machines: { measured: 1, unmeasured: 1 }, snapshots: 1, live: 0, orphans: 0, owned: 0, unmatched: 0 });
  assert.deepEqual(r.windows.after, { measured: true, machines: { measured: 1, unmeasured: 1 }, snapshots: 1, live: 1, orphans: 1, owned: 0, unmatched: 0 });
});

test("a raw orphan-counts input runs through the reader with its defaults", () => {
  const server = (pid, session) => ({ id: `p${pid}`, pid, start: `s${pid}`, session, command: "dev", state: "running" });
  const raw = {
    tasks: [{ session: "done", endedAt: "2026-12-11T01:00:00Z" }],
    snapshots: [{ at: "2026-12-11T02:00:00Z", procs: [server(101, "done"), server(102, "elsewhere")],
      live: [{ pid: 101, start: "s101" }, { pid: 102, start: "s102" }] }],
  };
  const r = sampleCleanup([raw, { all: window(1, 2, 0, 0) }]);
  assert.deepEqual(r.windows.all, { measured: true, machines: { measured: 2, unmeasured: 0 }, snapshots: 2, live: 4, orphans: 3, owned: 0, unmatched: 1 });
});

test("empty or inconsistent input is refused, not counted", () => {
  assert.throws(() => sampleCleanup([]), InputError);
  assert.throws(() => sampleCleanup([{}]), InputError);
  assert.throws(() => sampleCleanup([{ all: { measured: true, snapshots: 1, live: 5, orphans: 1, owned: 0, unmatched: 0 } }]), InputError);
  assert.throws(() => sampleCleanup([{ all: { measured: true, snapshots: 0, live: 0, orphans: 0, owned: 0, unmatched: 0 } }]), InputError);
  assert.throws(() => sampleCleanup([{ all: { orphans: 1 } }]), InputError);
  assert.equal(run("--json").status, 2);
  const dir = tmp("onrails-lean-sample-cleanup-bad-");
  put(dir, "null.json", "null");
  put(dir, "broken.json", "{");
  assert.equal(run(join(dir, "null.json")).status, 2);
  assert.equal(run(join(dir, "broken.json")).status, 2);
});
