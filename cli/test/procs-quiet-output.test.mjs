// Tests for #1871, the code review's findings on `procs.mjs quiet` (#1785): it prints one stderr line when the loop-job
// list changes, not two a sample; a refusal a retry can't change exits 1, as coordinate 6.1 reads exit 2 as "call it
// again"; and its streak and key files go through the store's own private writer. On the fake machine: its clock moves
// only when quiet sleeps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import { main as askMain } from "../../.agents/skills/ask/scripts/procs.mjs";
import { main as kitMain } from "../../scripts/procs.mjs";
import { registryPath } from "../src/procs-store.mjs";
import { logger } from "./helpers.mjs";
import { fakeSys, repoFile, run } from "./procs-fake.mjs";

const POSIX = { skip: process.platform === "win32" ? "Windows has no POSIX modes" : false };
// A process table with one harmless shell in it: no loop job. busy adds another agent's claude process.
const calm = async () => [{ pid: 4242, ppid: 1, args: "bash" }];
const busy = async () => [{ pid: 4242, ppid: 1, args: "bash" }, { pid: 4343, ppid: 1, args: "claude --print" }];

// quiet from the ask skill's copy, the one with the gate's rule beside it.
async function quiet(sys, rows, argv, extra = {}) {
  const log = logger();
  const code = await askMain(["quiet", ...argv], { sys, log, rows, ...extra });
  return { code, out: log.text() };
}

// The lines a call writes to this process's stderr, the stream the agent's shell reads back.
async function stderrOf(fn) {
  const chunks = [], write = process.stderr.write;
  process.stderr.write = (chunk, ...rest) => {
    chunks.push(String(chunk));
    rest.find((a) => typeof a === "function")?.();
    return true;
  };
  try { return { result: await fn(), lines: chunks.join("").split("\n").filter(Boolean) }; } finally { process.stderr.write = write; }
}

test("AC-1871-1: WHEN `quiet` samples a quiet machine 30 times THEN it prints at most 2 lines to stderr", async () => {
  const sys = fakeSys();
  let samples = 0;
  const counted = async () => (samples++, calm());
  const { result, lines } = await stderrOf(() => quiet(sys, counted, ["--minutes", "10", "--max", "435"]));
  assert.equal(samples, 30, "one sample every 15 s, from 0 s to 435 s");
  assert.equal(result.code, 2, result.out);
  assert.equal(result.out, "not yet: quiet for 435 of 600 s");
  assert.ok(lines.length <= 2, `${lines.length} lines:\n${lines.join("\n")}`);
});

test("quiet prints one stderr line each time the loop-job list changes, and none while it stays the same", async () => {
  const sys = fakeSys();
  let n = 0;
  const changing = async () => (++n <= 3 || n > 6 ? calm() : busy());
  const err = logger();
  const r = await quiet(sys, changing, ["--minutes", "10", "--max", "135"], { err });
  assert.equal(n, 10);
  assert.equal(r.code, 2, r.out);
  const lines = err.text().split("\n");
  assert.equal(lines.length, 3, err.text());
  assert.match(lines[0], /no other loop job/i);
  assert.match(lines[1], /4343 claude/);
  assert.match(lines[2], /no other loop job/i);
});

test("AC-1871-2: WHEN `quiet` is refused (bad flags, or no gate rule beside it) THEN it exits 1, not 2", async () => {
  const sys = fakeSys();
  for (const argv of [["--minutes", "0"], ["--minutes", "soon"], ["--max", "-1"], ["--max", "541"], ["--minutes"],
    ["--max", "1", "--max", "2"], ["--bogus"]]) {
    const r = await quiet(sys, calm, argv);
    assert.equal(r.code, 1, `quiet ${argv.join(" ")}: ${r.out}`);
  }
  // The CLI's copy and the kit's scripts/ copy have no gate rule beside them.
  const cli = await run(sys, ["quiet", "--max", "1"], { rows: calm });
  const log = logger();
  const kit = { code: await kitMain(["quiet", "--max", "1"], { sys, log, rows: calm }), out: log.text() };
  for (const r of [cli, kit]) {
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /ask skill's copy/);
  }
  // Not a refusal: --max passing first still exits 2, so the caller calls it again.
  assert.equal((await quiet(sys, calm, ["--minutes", "1", "--max", "1"])).code, 2);
});

test("AC-1871-3: WHEN `procs-wait.mjs` writes its streak or key file THEN it uses the store's exported writer, and the file is still 0600 in a 0700 folder", POSIX, async () => {
  const sys = fakeSys();
  assert.equal((await quiet(sys, calm, ["--minutes", "10", "--max", "15"])).code, 2);
  const logs = join(dirname(registryPath(sys, sys.cwd)), "logs");
  for (const name of ["quiet-streak.json", "quiet-streak.key"]) {
    assert.equal(statSync(join(logs, name)).mode & 0o777, 0o600, name);
  }
  assert.equal(statSync(logs).mode & 0o777, 0o700, "the logs folder");
  const wait = repoFile("scripts/procs-wait.mjs"), store = repoFile("scripts/procs-store.mjs");
  assert.match(store, /^export function replace\(/m, "the store exports its private writer");
  assert.match(wait, /^import \{[^}]*\breplace\b[^}]*\} from "\.\/procs-store\.mjs";$/m, "procs-wait.mjs imports it");
  assert.doesNotMatch(wait, /writeFileSync|renameSync|function writePrivate/, "and keeps no writer of its own");
});
