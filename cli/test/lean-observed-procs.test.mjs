// #3092 slice 2: scripts/lean/observed-procs.mjs partitions one saved registry snapshot by session, runs orphan-counts.mjs
// on each share, and counts the finished sessions that left a registered process running, apart from running sessions.
// Sessions with missing evidence stay out of the denominator. Synthetic samples only: every id, pid and command is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { observeProcs } from "../../scripts/lean/observed-procs.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/observed-procs.mjs", import.meta.url));
const AT = "2026-12-11T06:00:00Z";

const rec = (id, pid, session) => ({ id, pid, start: `start-${pid}`, session, command: "pnpm dev", state: "running" });
const alive = (pid) => ({ pid, start: `start-${pid}` });

// Two finished sessions with matching registry and liveness evidence: "done-a" still owns two live processes, "done-b"
// stopped its one (pid 203 is gone). "busy" is still running with one live process of its own.
function example() {
  return {
    snapshot: {
      at: AT,
      procs: [rec("p0001", 201, "done-a"), rec("p0002", 202, "done-a"), rec("p0003", 203, "done-b"), rec("p0004", 204, "busy")],
      live: [alive(201), alive(202), alive(204)],
    },
    sessions: [
      { session: "done-a", endedAt: "2026-12-11T05:00:00Z" },
      { session: "done-b", endedAt: "2026-12-11T05:30:00Z" },
      { session: "busy", endedAt: null },
    ],
  };
}

function run(input, ...flags) {
  const file = join(tmp("onrails-lean-observed-procs-"), "input.json");
  writeFileSync(file, JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...flags, file], { encoding: "utf8" });
}

test("AC-1913222-1: one affected finished session of two, two leftover processes, running sessions apart", () => {
  const { counts, evidence } = observeProcs(example());
  assert.deepEqual(counts, { sessions: 3, unavailable: 0, finished: 2, affected: 1, leftover: 2, running: 1, runningLive: 1 });
  assert.equal(evidence, null);
  const cli = run(example());
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout, "sessions 3, unavailable 0, finished 2, affected 1 of 2, leftover processes 2\n"
    + "running sessions 1, their live processes 1 (not in the finished count)\n");
  for (const leak of ["done-a", "busy", "p0001", "201", "pnpm dev", "start-"]) assert.ok(!cli.stdout.includes(leak), `"${leak}" leaked`);
});

test("AC-1913222-1: liveness is the registry's own: a reused pid is not a leftover process", () => {
  const input = example();
  input.snapshot.live[1] = { pid: 202, start: "another-process" };
  assert.deepEqual(observeProcs(input).counts, { sessions: 3, unavailable: 0, finished: 2, affected: 1, leftover: 1, running: 1, runningLive: 1 });
});

test("AC-1913222-1: a live record of another session is never credited to this one", () => {
  const input = example();
  input.snapshot.procs.push(rec("p0005", 205, "not-listed"));
  input.snapshot.live.push(alive(205));
  assert.equal(observeProcs(input).counts.leftover, 2);
});

test("AC-1913222-2: a session missing an input is unavailable and stays out of the denominator", () => {
  const input = example();
  delete input.sessions[0].endedAt; // done-a: no record of whether it finished
  input.sessions[1].endedAt = "2026-12-11T07:00:00Z"; // done-b: ended after the snapshot, so it shows nothing
  assert.deepEqual(observeProcs(input).counts, { sessions: 3, unavailable: 2, finished: 0, affected: 0, leftover: 0, running: 1, runningLive: 1 });
  const cli = run(input);
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /^sessions 3, unavailable 2, finished 0, affected 0 of 0, leftover processes 0\n/);
});

test("AC-1913222-2: without liveness or registry evidence every session is unavailable, never a pass", () => {
  for (const [drop, word] of [["live", "liveness"], ["procs", "registry"]]) {
    const input = example();
    delete input.snapshot[drop];
    const result = observeProcs(input);
    assert.deepEqual(result.counts, { sessions: 3, unavailable: 3, finished: 0, affected: 0, leftover: 0, running: 0, runningLive: 0 });
    const cli = run(input);
    assert.equal(cli.status, 0, cli.stderr);
    assert.equal(cli.stdout, `sessions 3, unavailable 3, finished 0, affected 0 of 0, leftover processes 0\nno ${word} evidence supplied: every session is unavailable\n`);
  }
  const none = example();
  delete none.snapshot;
  assert.equal(observeProcs(none).evidence, "no snapshot evidence supplied");
});

test("bad input exits 2 and names a field path, never a value", () => {
  const local = example();
  local.snapshot.at = "2026-12-11 06:00";
  const bad = run(local);
  assert.equal(bad.status, 2);
  assert.equal(bad.stderr, "observed-procs: input.snapshot.at: expected an ISO UTC time ending in Z\n");
  const twice = example();
  twice.sessions.push({ session: "busy", endedAt: null });
  assert.match(run(twice).stderr, /input\.sessions\[3\]\.session: listed twice/);
  const pid = example();
  pid.snapshot.live.push({ pid: "x" });
  const pidRun = run(pid);
  assert.equal(pidRun.status, 2);
  assert.ok(!pidRun.stderr.includes("done-a"));
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" }).status, 2);
});

test("--json prints the same counts", () => {
  const cli = run(example(), "--json");
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).counts.affected, 1);
});
