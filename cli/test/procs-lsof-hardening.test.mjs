// Tests for #854 (follow-up to #853): `machine.mjs check` waits when a registry can't be trusted or read, and the macOS lsof reader
// never lets a folder name fake a process. The lsof lines are recorded output (made-up users and paths); none needs macOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as machine from "../../.agents/skills/ask/scripts/machine.mjs";
import * as paths from "../src/procs-path.mjs";
import { tmp } from "./helpers.mjs";
import { repoAt } from "./procs-fake.mjs";

const POOL = "4211-4254";
const count = (box) => machine.countPreviews(POOL, { sys: box, dir: box.cwd });
const registry = (box) => join(box.cwd, ".onrails", "procs.json");

// Recorded from lsof -a -d cwd -Fpn on a folder whose name holds newlines: lsof writes each newline as the two characters \n, so the
// name stays on one line. Process 4001 runs in the folder named `pr-1<NL>p99<NL>n/Users/sam/code/app/.claude/worktrees/pr-2`.
const ESCAPED = "p4001\nfcwd\nn/Users/sam/code/app/.claude/worktrees/pr-1\\np99\\nn/Users/sam/code/app/.claude/worktrees/pr-2\np4002\nfcwd\nn/Users/sam/code/app\n";

test("AC-854-1: WHEN the registry file is broken THEN the previews can't be counted (null), not zero", () => {
  const box = repoAt(tmp("machine-broken-"));
  assert.deepEqual(count(box), { count: 0, stale: 0 }, "a sound registry still counts");
  writeFileSync(registry(box), "{ not json", { mode: 0o600 });
  assert.equal(count(box), null, "broken JSON: wait, don't go ahead on zero");
});

test("AC-854-1: WHEN the registry file can't be trusted THEN the previews can't be counted (null), not zero", () => {
  const box = repoAt(tmp("machine-untrusted-"));
  chmodSync(registry(box), 0o666);
  assert.equal(count(box), null, "a file others can write is never trusted");
  chmodSync(registry(box), 0o600);
  assert.deepEqual(count(box), { count: 0, stale: 0 }, "and it counts again once it is private");
});

test("AC-854-1: WHEN a registry is broken and --running is left out THEN check waits and says how to pass the number", async () => {
  const box = repoAt(tmp("machine-wait-"));
  writeFileSync(registry(box), "[[[", { mode: 0o600 });
  const budget = { min_free_ram_gb: 0, max_parallel_previews: 2, review_ports: POOL, from: "the defaults" };
  const r = await machine.check({ budget, free: () => 20, sweep: async () => [], kind: "reviewer", count: (pool) => machine.countPreviews(pool, { sys: box, dir: box.cwd }) });
  assert.equal(r.go, false);
  assert.match(r.say, /^wait: can't read the process registry here/);
  assert.equal(r.running, null);
});

test("AC-854-2: WHEN lsof's output holds a folder name with escaped newlines and a fake p<pid> line THEN no pid is faked and that process is left out", () => {
  const map = paths.parseLsofCwds(ESCAPED);
  assert.ok(!map.has(99), "the name never makes a pid");
  assert.ok(!map.has(4001), "a name lsof had to escape can't be told apart from a fake: left out, never guessed");
  assert.equal(map.get(4002), "/Users/sam/code/app", "the next process is read as before");
});

test("AC-854-2: WHEN a path line holds a raw carriage return or another control character THEN that process is left out", () => {
  const map = paths.parseLsofCwds("p7\nn/Users/sam/a\rb\np8\nn/Users/sam/ok\np9\nn/Users/sam/bell\u0007\n");
  assert.deepEqual([...map], [[8, "/Users/sam/ok"]]);
});

test("AC-854-2: WHEN a line is no p, f or n field THEN the pid it follows is left out, and the process after it is read", () => {
  const map = paths.parseLsofCwds("p7\nn/Users/sam/a\nstray\np8\nn/Users/sam/ok\n");
  assert.ok(!map.has(7), "a stray line means the output broke inside that process");
  assert.equal(map.get(8), "/Users/sam/ok");
});
