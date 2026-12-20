// #3341 slice 5: the m1-scope-clean example runs the real orphan-counts CLI on a saved snapshot and counts only the
// finished job's orphan, with every process start and signal refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const DIR = "scripts/lean/examples/m1-scope-clean";
const CLI = "scripts/lean/orphan-counts.mjs";
const GUARD = `./${DIR}/no-processes.mjs`;
const SNAPSHOT = `${DIR}/snapshot.json`;

// Worked out by hand from snapshot.json, not from the CLI: two live records; the finished job's (ended 10:00, snapshot
// 12:00) is the one orphan; the ongoing job's (endedAt null) is owned; every record has a task, so none is unmatched.
const EXPECTED = { all: { measured: true, snapshots: 1, live: 2, orphans: 1, owned: 1, unmatched: 0 } };

const run = (...args) => spawnSync(process.execPath, ["--import", GUARD, CLI, ...args], { cwd: ROOT, encoding: "utf8", env: safeEnv() });

test("AC-3341-5: the saved snapshot counts only the finished job's orphan, without starting processes", () => {
  const before = readFileSync(`${ROOT}/${SNAPSHOT}`, "utf8");
  const res = run("--json", SNAPSHOT);
  assert.equal(res.status, 0, res.stderr);
  assert.doesNotMatch(res.stderr, /no-processes/, "the count tried to start or signal a process");
  const result = JSON.parse(res.stdout);
  assert.deepEqual(result, EXPECTED);
  assert.notEqual(result.all.orphans, result.all.live, "a blind live-process count would call both servers orphans");
  assert.equal(readFileSync(`${ROOT}/${SNAPSHOT}`, "utf8"), before, "the snapshot was changed");
});

test("the guard is really loaded and refuses a process signal, so a passing run proves none was tried", () => {
  const res = spawnSync(process.execPath, ["--import", GUARD, "-e", "process.kill(process.pid, 0)"],
    { cwd: ROOT, encoding: "utf8", env: safeEnv() });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /no-processes: process\.kill was called/);
});

test("the README's command and worked result match the real CLI", () => {
  const readme = readFileSync(`${ROOT}/${DIR}/README.md`, "utf8");
  assert.ok(readme.includes(`node --import ${GUARD} ${CLI} ${SNAPSHOT}`), "the copyable command is missing");
  const res = run(SNAPSHOT);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /\| all \| 1 \| 2 \| 1 \| 1 \| 0 \|/);
  for (const line of res.stdout.trim().split("\n")) assert.ok(readme.includes(line), `worked result lacks: ${line}`);
  for (const leak of ["demo-finished-job", "demo-ongoing-job", "p0a01", "pnpm dev", "4190001"]) {
    assert.ok(!res.stdout.includes(leak), `"${leak}" leaked`);
  }
});
