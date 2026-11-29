// Tests for #849 (part 3 of #842): `procs.mjs stop worktrees` reads each process's folder on macOS with one lsof, says it can't
// tell on Windows and changes nothing, and `machine.mjs check` counts the preview servers in the registry itself. lsof is always
// a fake runner here (recorded output, made-up users and paths): no test needs macOS or runs the real lsof.
import { test } from "node:test";
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import * as machine from "../../.agents/skills/ask/scripts/machine.mjs";
import * as paths from "../src/procs-path.mjs";
import * as sys from "../src/procs-sys.mjs";
import { tmp } from "./helpers.mjs";
import { AGENT, STALE, fakeSys, inRepo, repoAt, run, seed, signals } from "./procs-fake.mjs";

const DAY = 24 * 3600;
const SERVER = "node /x/vite.js preview --port 4211";
const LSOF = "/usr/sbin/lsof";
const LSOF_ARGS = ["-a", "-d", "cwd", "-Fpn"];

// What lsof prints for -a -d cwd -Fpn: a `p<pid>` line, then `n<path>` for that process. Process 502 could not be read (no n line).
const RECORDED = ["p1", "n/", "p502", "p4001", "fcwd", "n/Users/sam/code/app/.claude/worktrees/pr-1/apps/web", "p4002", "n/Users/sam/code/app", ""].join("\n");

// A runner that answers like spawnSync, and records what it was asked to start.
const runner = (answer) => {
  const asked = [];
  const run = (cmd, args, opts) => { asked.push({ cmd, args, opts }); return typeof answer === "function" ? answer(cmd, args) : answer; };
  return Object.assign(run, { asked });
};

// A fake macOS machine whose folders come from the real reader fed `lsof`'s output; procs says where each PID runs and its age in seconds.
function mac(answer, procs, ages = {}) {
  const box = fakeSys({ platform: "darwin", procs, git: inRepo("") });
  const lsof = runner(answer(join(realpathSync(box.cwd), ".claude", "worktrees")));
  box.cwds = realSys(lsof).cwds;
  box.ages = (pids) => new Map(pids.map((pid) => [pid, ages[pid] ?? 60]));
  return { box, lsof };
}
const realSys = (run, platform = "darwin") => sys.realSys({ platform, run });

test("AC-849-1: WHEN lsof's -Fpn output is read THEN each p<pid> line gets the n<path> after it, and a process it couldn't read is left out", () => {
  const map = paths.parseLsofCwds(RECORDED);
  assert.deepEqual([...map], [[1, "/"], [4001, "/Users/sam/code/app/.claude/worktrees/pr-1/apps/web"], [4002, "/Users/sam/code/app"]]);
  assert.ok(!map.has(502), "no path line: never guessed");
  assert.deepEqual([...paths.parseLsofCwds("p7\nn(unknown)\np8\nn/ok folder/with spaces\n")], [[8, "/ok folder/with spaces"]], "a name that isn't a path is no folder");
  assert.deepEqual([...paths.parseLsofCwds("p7\nn/a\np7\nn/b\np9\nn/c\n")], [[9, "/c"]], "a pid listed twice can't be told, so it is dropped");
  assert.equal(paths.parseLsofCwds("").size, 0);
  assert.equal(paths.parseLsofCwds(null).size, 0);
});

test("AC-849-1: WHEN stop worktrees runs on macOS THEN sys.cwds() starts /usr/sbin/lsof -a -d cwd -Fpn once, by its full path, and reads its output", () => {
  const ok = runner({ status: 0, stdout: RECORDED, stderr: "" });
  const map = realSys(ok).cwds();
  assert.equal(ok.asked.length, 1, "one call for every process");
  assert.equal(ok.asked[0].cmd, LSOF, "a full path, never PATH");
  assert.deepEqual(ok.asked[0].args, LSOF_ARGS);
  assert.equal(map.get(4001), "/Users/sam/code/app/.claude/worktrees/pr-1/apps/web");
  assert.equal(realSys(runner({ status: 1, stdout: RECORDED, stderr: "lsof: WARNING: can't stat() fuse file system" })).cwds().get(4002), "/Users/sam/code/app", "lsof exits 1 when it couldn't read some process: the rest is still its answer");
});

test("AC-849-1: WHEN lsof is missing, fails, or lists nothing THEN cwds() can't tell (null), never a guess", () => {
  const missing = Object.assign(new Error("spawnSync /usr/sbin/lsof ENOENT"), { code: "ENOENT" });
  for (const answer of [{ error: missing, status: null, stdout: null }, { status: 2, stdout: RECORDED }, { status: null, signal: "SIGTERM", stdout: "" }, { status: 0, stdout: "" }, { status: 0, stdout: "p9\n" }, { status: 0, stdout: undefined }]) {
    assert.equal(realSys(runner(answer)).cwds(), null, JSON.stringify(answer));
  }
});

test("AC-849-1: only macOS asks lsof: Linux reads /proc, and Windows and anywhere else can't tell", () => {
  const never = runner(() => assert.fail("lsof is for macOS only"));
  assert.equal(realSys(never, "win32").cwds(), null);
  assert.equal(realSys(never, "freebsd").cwds(), null);
  if (process.platform === "linux") assert.ok(realSys(never, "linux").cwds() instanceof Map, "/proc, not lsof");
  assert.equal(never.asked.length, 0);
});

test("AC-849-1: WHEN the sweep runs on a macOS machine THEN it stops the servers lsof puts in a worktree, and nothing else", async () => {
  const { box, lsof } = mac(
    (wt) => ({ status: 0, stdout: `p4001\nfcwd\nn${join(wt, "pr-1")}\np4002\nn${join(wt, "pr-1", "apps", "web")}\np4003\nn${join(wt, "..", "..", "elsewhere")}\np4004\nn${join(wt, "pr-2")}\n`, stderr: "" }),
    { 4001: { args: SERVER }, 4002: { parent: 4001, args: "workerd serve" }, 4003: { args: SERVER }, 4004: { args: SERVER } },
    { 4001: 2 * DAY, 4002: 2 * DAY, 4003: 2 * DAY, 4004: 60 },
  );
  const r = await run(box, ["stop", "worktrees", "--yes"]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Running in this repo's worktrees, older than 3 h \(1\):\n- pid 4001 · .* · pr-1 · node vite\.js …\n/);
  assert.ok(!box.live.has(4001) && !box.live.has(4002), "the server and its child");
  assert.ok(box.live.has(4003) && box.live.has(4004) && box.live.has(AGENT), "outside the worktrees, too young, and the agent");
  assert.equal(lsof.asked.every((c) => c.cmd === LSOF), true);
});

test("AC-849-1: WHEN lsof can't be run on macOS THEN stop worktrees says it can't tell and changes nothing", async () => {
  const { box } = mac(() => ({ error: new Error("ENOENT"), status: null, stdout: null }), { 4001: { args: SERVER } }, { 4001: 2 * DAY });
  const r = await run(box, ["stop", "worktrees", "--yes"]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Can't read where processes run on darwin \(macOS reads them with lsof, and it gave no answer\), so nothing was changed\. Stop one by hand with `stop <pid>` after the person says yes\./);
  assert.deepEqual(signals(box), []);
  assert.ok(box.live.has(4001));
});

test("AC-849-2: WHEN stop worktrees runs on Windows THEN it says it can't tell where processes run, names stop <pid>, and changes nothing", async () => {
  const box = fakeSys({ platform: "win32", procs: { 4001: { args: SERVER }, 4002: {} }, git: inRepo("") });
  box.cwds = realSys(runner(() => assert.fail("Windows never asks lsof")), "win32").cwds;
  for (const argv of [["stop", "worktrees", "--yes"], ["stop", "worktrees", "--in", join(".claude", "worktrees", "pr-1"), "--yes"], ["stop", "worktrees"]]) {
    const r = await run(box, argv, { ask: async () => "y" });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /^Can't read where processes run on win32 \(Windows has no way to read them here\), so nothing was changed\. Stop one by hand with `stop <pid>` after the person says yes\.$/, argv.join(" "));
  }
  assert.deepEqual(signals(box), []);
  assert.ok(box.live.has(4001) && box.live.has(4002), "nothing was stopped");
});

test("AC-849-3: WHEN a reviewer or a browser asks and --running is not given THEN the previews in the registry are counted, in the review pool only", async () => {
  const box = repoAt(tmp("machine-count-"), { procs: { 4000: {}, 4002: {} } });
  const start = (...command) => run(box, ["start", "--why", "QA of #7", "--until", "the checks are done", "--", ...command]);
  assert.deepEqual(machine.countPreviews("4211-4254", { sys: box, dir: box.cwd }), { count: 0, stale: 0 }, "the one record has no port");
  seed(box, { ...STALE, id: "p0bee", pid: 4002, start: "start-4002", command: "vite preview --port 4240" }); // another session's, its owner gone
  assert.deepEqual(machine.countPreviews("4211-4254", { sys: box, dir: box.cwd }), { count: 1, stale: 1 }, "a stale preview still holds its port and its memory");
  for (const command of [["pnpm", "dev", "--port", "4220"], ["vite", "preview", "--port=4221"], ["pnpm", "preview", "-p", "4254"], ["pnpm", "dev", "--port", "4300"], ["vite", "preview", "--port", "42"], ["node", "-e", "4230"]]) assert.equal((await start(...command)).code, 0);
  assert.deepEqual(machine.countPreviews("4211-4254", { sys: box, dir: box.cwd }), { count: 4, stale: 1 }, "three started here and the stale one are in the pool; 4300, 42 and a bare number are not");
  assert.deepEqual(machine.countPreviews("4300-4300", { sys: box, dir: box.cwd }), { count: 1, stale: 0 }, "the pool is the profile's review_ports");
  const none = fakeSys({ git: inRepo("") });
  none.info = () => null;
  assert.equal(machine.countPreviews("4211-4254", { sys: none, dir: none.cwd }), null, "can't read the process list: null, not 0");
});

test("AC-849-3: WHEN --running is left out THEN check waits at max_parallel_previews by its own count, and --running still wins", async () => {
  const budget = { min_free_ram_gb: 5, max_parallel_previews: 2, review_ports: "4211-4254", from: "docs/profile.toml" };
  const sweep = async () => [];
  const base = { budget, free: () => 20, sweep };
  const asked = [];
  const count = (pool) => (asked.push(pool), { count: 2, stale: 0 });
  const full = await machine.check({ ...base, kind: "reviewer", count });
  assert.equal(full.go, false);
  assert.equal(full.say, "wait: 2 reviewers or browser checks are running, and max_parallel_previews is 2 (docs/profile.toml). Start the next when one ends.");
  assert.equal(full.running, 2);
  assert.deepEqual(asked, ["4211-4254"], "it asks about the profile's pool");
  assert.equal((await machine.check({ ...base, kind: "browser", count })).go, false);
  assert.equal((await machine.check({ ...base, kind: "reviewer", running: 0, count })).go, true, "a number from the caller is taken as it is");
  const room = await machine.check({ ...base, kind: "reviewer", count: () => ({ count: 1, stale: 0 }) });
  assert.equal(room.go, true);
  assert.equal(room.running, 1);
  const before = asked.length;
  assert.equal((await machine.check({ ...base, kind: "builder", count })).go, true, "a builder starts no preview, so none is counted");
  assert.equal(asked.length, before);
  const stale = await machine.check({ ...base, kind: "reviewer", count: () => ({ count: 2, stale: 1 }) });
  assert.match(stale.say, /Start the next when one ends\. 1 of them is stale: `node \.agents\/skills\/ask\/scripts\/procs\.mjs stop stale` clears it\.$/);
  assert.ok(!stale.say.includes("\n"), "one line");
});

test("AC-849-3: WHEN the registry can't be read THEN a reviewer or a browser waits and says how to give the number, and the RAM verdict counts previews too", async () => {
  const budget = { min_free_ram_gb: 5, max_parallel_previews: 2, review_ports: "4211-4254", from: "docs/profile.toml" };
  const blind = await machine.check({ budget, free: () => 20, sweep: async () => [], kind: "reviewer", count: () => null });
  assert.equal(blind.go, false);
  assert.match(blind.say, /^wait: can't read the process registry here, so the previews running can't be counted\. Start no reviewer now, or say how many run with --running <n>\.$/);
  assert.equal((await machine.check({ budget, free: () => 20, sweep: async () => [], kind: "reviewer", running: 1, count: () => null })).go, true, "--running makes the count unnecessary");
  const low = await machine.check({ budget, free: () => 1, sweep: async () => [], kind: "reviewer", count: () => ({ count: 1, stale: 0 }) });
  assert.match(low.say, /^run fewer: 1\.0 GB free, .* \(1 running: let one finish first\)\.$/);
});

test("AC-849-3: WHEN --running is left out THEN the command prints the number it counted in --json, and a --running that isn't a number still exits 2", async () => {
  const lines = [];
  const code = await machine.main(["check", "--kind", "reviewer", "--json"], { budget: { min_free_ram_gb: 0, max_parallel_previews: 1, review_ports: "4211-4254", from: "the defaults" }, free: () => 20, sweep: async () => [], count: () => ({ count: 1, stale: 0 }), log: (l) => lines.push(l) });
  assert.equal(code, 1);
  const out = JSON.parse(lines.join("\n"));
  assert.equal(out.go, false);
  assert.equal(out.running, 1);
  assert.equal(await machine.main(["check", "--kind", "reviewer", "--running", "x"], { log: () => {} }), 2);
});
