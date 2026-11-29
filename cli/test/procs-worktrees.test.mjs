// Tests for `procs.mjs stop worktrees` (#842): what is left running inside the kit's worktrees (.claude/worktrees/*),
// registered or not, is listed and stopped, and nothing else is. The fake machine answers where each process runs
// and how old it is; one real planted process proves a removed worktree is left with nothing running in it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "./child.mjs";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEtime, realSys } from "../src/procs-sys.mjs";
import { worktreeOf } from "../src/procs-worktrees.mjs";
import { safePath, tmp } from "./helpers.mjs";
import { AGENT, SCRIPT, STALE, fakeSys, inRepo, records, repoAt, run, signals, stamp } from "./procs-fake.mjs";

const H = 3600, DAY = 24 * H;

// A fake machine in a repo whose main checkout is the temp folder. cwds maps a PID to the folder it runs in, ages to
// its age in seconds; a PID with no entry in ages is brand new. wt(name) is one of the repo's kit worktrees.
function machine({ procs = {}, cwds = {}, ages = {}, sys = fakeSys({ procs, git: inRepo("") }) } = {}) {
  const root = realpathSync(sys.cwd);
  const wt = (name) => join(root, ".claude", "worktrees", name);
  const where = (map) => Object.fromEntries(Object.entries(map).map(([pid, c]) => [pid, typeof c === "function" ? c(wt, root) : c]));
  const at = where(cwds);
  sys.cwds = () => new Map(Object.entries(at).map(([pid, c]) => [Number(pid), c]));
  sys.ages = (pids) => new Map(pids.map((pid) => [pid, ages[pid] ?? 60]));
  return { sys, root, wt };
}
const gone = (sys, ...pids) => pids.every((p) => !sys.live.has(p));
const alive = (sys, ...pids) => pids.every((p) => sys.live.has(p));

test("AC-842-2: WHEN the sweep runs THEN it stops old processes in this repo's worktrees, registered or not, and nothing else", async () => {
  const { sys } = machine({
    procs: {
      4001: { args: "node /x/vite.js preview --port 4211" }, 4002: { parent: 4001, args: "workerd serve" }, 4003: {}, 4004: {}, 4005: {}, 4006: { parent: AGENT },
      4007: { args: "/usr/local/bin/claude --resume" }, 4008: { args: "python3 -m http.server" },
    },
    cwds: { 4001: (wt) => wt("pr-1"), 4002: (wt) => join(wt("pr-1"), "apps", "web"), 4003: (wt) => wt("pr-2"), 4004: (_, root) => root, 4005: "/other/repo/.claude/worktrees/x",
      4006: (wt) => wt("pr-2"), 4007: (wt) => wt("pr-1"), 4008: (wt) => `${wt("pr-9")} (deleted)` },
    ages: { 4001: 4 * DAY, 4002: 4 * DAY, 4003: 1 * H, 4004: 4 * DAY, 4005: 4 * DAY, 4006: 4 * DAY, 4007: 4 * DAY, 4008: 2 * DAY },
  });
  const r = await run(sys, ["stop", "worktrees", "--yes"]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Running in this repo's worktrees, older than 3 h \(2\):\n- pid 4001 · 4d 0h · 2 MB · pr-1 · node \/x\/vite\.js preview --port 4211\n- pid 4008 · 2d 0h · 2 MB · pr-9 \(removed\) · python3 -m http\.server\n/);
  assert.ok(gone(sys, 4001, 4002, 4008), "the servers and the child of one are gone");
  assert.ok(alive(sys, 4003, 4004, 4005, 4006, 4007, AGENT), "too young, in the main checkout, in another repo, started by a live agent, an agent itself");
  assert.deepEqual(new Set(signals(sys).map((c) => c.split(" ")[1])), new Set(["4001", "4002", "4008"]));
  assert.match(r.out, /Nothing is left running there\.$/);
});

test("AC-842-2: WHEN nobody has said yes THEN it lists what it would stop and signals nothing, and a yes at the prompt stops it", async () => {
  const set = () => machine({ procs: { 4001: {} }, cwds: { 4001: (wt) => wt("pr-1") }, ages: { 4001: 2 * DAY } }).sys;
  const asked = [];
  for (const answer of [undefined, "n", ""]) {
    const sys = set();
    const r = await run(sys, ["stop", "worktrees"], answer === undefined ? {} : { ask: async (q) => (asked.push(q), answer) });
    assert.equal(r.code, 1);
    assert.match(r.out, /- pid 4001 .*\nLeft everything alone\. Ask the person first \(on Full, go ahead\)\. After a yes: node \.agents\/skills\/ask\/scripts\/procs\.mjs stop worktrees --yes/);
    assert.deepEqual(signals(sys), []);
  }
  assert.deepEqual(asked, ["Stop it? [y/N] ", "Stop it? [y/N] "]);
  const yes = set();
  assert.equal((await run(yes, ["stop", "worktrees"], { ask: async () => "y" })).code, 0);
  assert.ok(gone(yes, 4001));
});

test("AC-842-2: WHEN a worktree is finished or removed THEN --in stops every process in it at any age, and leaves the other worktrees", async () => {
  const { sys, wt } = machine({
    procs: { 4010: {}, 4011: { parent: 4010 }, 4012: {}, 4013: {}, 4014: { parent: AGENT } },
    cwds: { 4010: (w) => w("pr-3"), 4011: (w) => join(w("pr-3"), "apps", "web"), 4012: (w) => `${w("pr-3")} (deleted)`, 4013: (w) => w("pr-4"), 4014: (w) => w("pr-3") },
  });
  const r = await run(sys, ["stop", "worktrees", "--in", join(".claude", "worktrees", "pr-3"), "--yes"]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`Running in ${wt("pr-3").replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")} \\(3\\):`));
  assert.ok(gone(sys, 4010, 4011, 4012, 4014), "young ones, a removed folder's, and one a live agent started: all in the worktree being finished");
  assert.ok(alive(sys, 4013, AGENT), "another worktree, and the agent");
  assert.equal((await run(sys, ["stop", "worktrees", "--in", wt("pr-3")])).out, `Nothing is running in ${wt("pr-3")}.`);
});

test("AC-842-2: --in takes a worktree only: never a folder that isn't one, and never the main checkout", async () => {
  const { sys, root } = machine({ procs: { 4020: {} }, cwds: { 4020: (_, r) => r } });
  const linked = join(root, "..", "linked-worktree");
  sys.git = (dir, args) => (args[0] === "worktree" ? `worktree ${root}\nHEAD abc\n\nworktree ${linked}\nHEAD def\n` : inRepo("")(dir, args));
  for (const folder of ["/", sys.home, ".", join(root, ".claude"), join(root, ".claude", "worktrees"), root, linked.replace("linked", "unlisted")]) {
    const r = await run(sys, ["stop", "worktrees", "--in", folder, "--yes"]);
    assert.equal(r.code, 2, `${folder}: ${r.out}`);
    assert.match(r.out, /nothing was changed\.$/);
  }
  assert.deepEqual(signals(sys), []);
  assert.match((await run(sys, ["stop", "worktrees", "--in", root, "--yes"])).out, /is the main checkout, not a worktree/);
  assert.equal((await run(sys, ["stop", "worktrees", "--in", linked, "--yes"])).code, 0, "a linked worktree git lists is a worktree too");
});

test("AC-842-2: a record whose owner is gone is stopped and forgotten, one whose owner lives is left, with the children it started", async () => {
  const sys = repoAt(tmp("procs-wt-reg-"), { procs: { 4000: {}, 4020: {}, 4021: { parent: 4020 } } });
  const live = { ...STALE, id: "p0ccc", pid: 4020, start: "start-4020", session: "s-1", agent: { pid: AGENT, start: `start-${AGENT}` } };
  const file = join(sys.cwd, ".onrails", "procs.json");
  writeFileSync(file, JSON.stringify({ version: 1, procs: [STALE, live] }), { mode: 0o600 });
  stamp(file);
  machine({ sys, cwds: { 4000: (wt) => wt("pr-1"), 4020: (wt) => wt("pr-1"), 4021: (wt) => wt("pr-1") }, ages: { 4000: 3 * DAY, 4020: 3 * DAY, 4021: 3 * DAY } });
  const r = await run(sys, ["stop", "worktrees", "--yes"]);
  assert.equal(r.code, 0, r.out);
  assert.ok(gone(sys, 4000) && alive(sys, 4020, 4021), r.out);
  assert.deepEqual(records(sys).map((x) => x.id), ["p0ccc"]);
});

test("AC-842-2: it never signals this script, its parent or the agent, or what sits above them, even in a worktree and old", async () => {
  const { sys } = machine({
    procs: { 4030: { args: "bash" }, 4031: { parent: 4030, args: "node" } },
    cwds: { 4030: (wt) => wt("pr-1"), 4031: (wt) => wt("pr-1"), [AGENT]: (wt) => wt("pr-1") },
    ages: { 4030: 5 * DAY, 4031: 5 * DAY, [AGENT]: 5 * DAY },
  });
  sys.live.get(AGENT).parent = 4031;
  const r = await run(sys, ["stop", "worktrees", "--in", worktreeOf(sys.cwds().get(4030)), "--yes"]);
  assert.match(r.out, /Nothing is running in /);
  assert.deepEqual(signals(sys), []);
});

test("AC-842-2: where it can't tell, it changes nothing and says so", async () => {
  const noProc = machine({ procs: { 4001: {} }, cwds: { 4001: (wt) => wt("pr-1") } }).sys;
  noProc.cwds = () => null;
  const a = await run(noProc, ["stop", "worktrees", "--yes"]);
  assert.equal(a.code, 1);
  assert.match(a.out, /Can't read where processes run on linux \(Linux has \/proc\), so nothing was changed\./);
  const noAge = machine({ procs: { 4001: {} }, cwds: { 4001: (wt) => wt("pr-1") } }).sys;
  noAge.ages = () => null;
  assert.match((await run(noAge, ["stop", "worktrees", "--yes"])).out, /Can't read how old processes are here, so nothing was changed\./);
  const noList = machine({ procs: { 4001: {} }, cwds: { 4001: (wt) => wt("pr-1") } }).sys;
  noList.table = () => null;
  assert.equal((await run(noList, ["stop", "worktrees", "--yes"])).code, 1);
  const outside = fakeSys({ procs: { 4001: {} } });
  outside.cwds = () => new Map();
  assert.match((await run(outside, ["stop", "worktrees", "--yes"])).out, /Run it inside a repo, or name one worktree with --in <folder>/);
  for (const sys of [noProc, noAge, noList, outside]) assert.deepEqual(signals(sys), []);
  assert.equal((await run(machine().sys, ["stop", "worktrees", "--older", "soon"])).code, 2);
  assert.equal((await run(machine().sys, ["stop", "worktrees", "--older", "-1"])).code, 2);
});

test("AC-842-2: --older sets the age, and 0 takes a young process too", async () => {
  const set = () => machine({ procs: { 4001: {} }, cwds: { 4001: (wt) => wt("pr-1") }, ages: { 4001: 2 * H } }).sys;
  const never = set();
  assert.match((await run(never, ["stop", "worktrees", "--yes"])).out, /Nothing is running in this repo's worktrees, older than 3 h\./);
  assert.ok(alive(never, 4001));
  for (const older of ["1", "0"]) { const sys = set(); await run(sys, ["stop", "worktrees", "--older", older, "--yes"]); assert.ok(gone(sys, 4001), older); }
});

test("AC-842-2: a real server planted in a temp worktree is gone after the worktree is removed and `stop worktrees --in` runs", async (t) => {
  if (process.platform !== "linux") return t.skip("a process's folder is read from /proc, on Linux");
  const root = tmp("procs-wt-real-"), wt = join(root, ".claude", "worktrees", "pr-77"), home = tmp("procs-wt-home-");
  mkdirSync(wt, { recursive: true });
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const server = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { cwd: wt, env, stdio: "ignore" });
  const exited = new Promise((done) => server.once("exit", done));
  const running = () => { try { process.kill(server.pid, 0); return server.exitCode === null; } catch { return false; } };
  try {
    assert.ok(running());
    rmSync(wt, { recursive: true }); // the worktree is removed while the server still runs in it
    const stop = spawnSync(process.execPath, [SCRIPT, "stop", "worktrees", "--in", wt, "--yes"], { cwd: root, env, encoding: "utf8", timeout: 30_000 });
    assert.equal(stop.status, 0, stop.stdout + stop.stderr);
    assert.match(stop.stdout, new RegExp(`- pid ${server.pid} · .* · pr-77 \\(removed\\) · .*setInterval`));
    assert.match(stop.stdout, /Stopped pid \d+\nNothing is left running there\.\n$/); // a real console.log ends its line
    await Promise.race([exited, new Promise((done) => setTimeout(done, 5000))]);
    assert.equal(running(), false, "the planted server is gone");
  } finally {
    if (running()) server.kill("SIGKILL"); // never leave it behind, even when an assertion fails
  }
});

test("AC-842-2: the real machine reads a process's folder and age, and ps's elapsed time parses", () => {
  assert.deepEqual(["00:05", "01:02:03", "3-02:01:05", "5", "", "x-1:00"].map(parseEtime), [5, 3723, 266465, null, null, null]);
  assert.equal(worktreeOf("/r/.claude/worktrees/pr-1/apps/web"), "/r/.claude/worktrees/pr-1");
  assert.equal(worktreeOf("/r/.claude/worktrees/pr-1 (deleted)"), "/r/.claude/worktrees/pr-1");
  assert.equal(worktreeOf("/r/.claude/worktrees"), null);
  assert.equal(worktreeOf("/r/apps/web"), null);
  const sys = realSys();
  assert.ok(sys.ages([process.pid]).get(process.pid) >= 0);
  if (process.platform !== "linux") return assert.equal(sys.cwds(), null, "elsewhere it can't tell, so the caller changes nothing");
  assert.equal(sys.cwds().get(process.pid), realpathSync(process.cwd()));
});
