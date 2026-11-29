// Tests for `procs.mjs stop worktrees` (#842): what is left running inside the kit's worktrees (.claude/worktrees/*),
// registered or not, is listed and stopped, and nothing else is. The fake machine answers where each process runs
// and how old it is; one real planted process proves a removed worktree is left with nothing running in it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "./child.mjs";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEtime, realSys } from "../src/procs-sys.mjs";
import { worktreeOf } from "../src/procs-hooks.mjs";
import { safePath, tmp } from "./helpers.mjs";
import { AGENT, SCRIPT, STALE, fakeSys, inRepo, records, repoAt, run, signals, stamp } from "./procs-fake.mjs";

const H = 3600, DAY = 24 * H;
// A server the sweep recognises: since #844 the sweep takes only servers and watchers (and records), never any process.
const SERVER = "node /x/vite.js preview --port 4211";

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
  // #844 shortened what the list shows of a command: its program and first word, no arguments (they can carry a token).
  assert.match(r.out, /Running in this repo's worktrees, older than 3 h \(2\):\n- pid 4001 · 4d 0h · 2 MB · pr-1 · node vite\.js …\n- pid 4008 · 2d 0h · 2 MB · pr-9 \(removed\) · python3 -m …\n/);
  assert.ok(gone(sys, 4001, 4002, 4008), "the servers and the child of one are gone");
  assert.ok(alive(sys, 4003, 4004, 4005, 4006, 4007, AGENT), "too young, in the main checkout, in another repo, started by a live agent, an agent itself");
  assert.deepEqual(new Set(signals(sys).map((c) => c.split(" ")[1])), new Set(["4001", "4002", "4008"]));
  assert.match(r.out, /Nothing is left running there\.$/);
});

test("AC-842-2: WHEN nobody has said yes THEN it lists what it would stop and signals nothing, and a yes at the prompt stops it", async () => {
  const set = () => machine({ procs: { 4001: { args: SERVER } }, cwds: { 4001: (wt) => wt("pr-1") }, ages: { 4001: 2 * DAY } }).sys;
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
  const set = () => machine({ procs: { 4001: { args: SERVER } }, cwds: { 4001: (wt) => wt("pr-1") }, ages: { 4001: 2 * H } }).sys;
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
    assert.match(stop.stdout, new RegExp(`- pid ${server.pid} · .* · pr-77 \\(removed\\) · node -e …\n`)); // #844: program and first word only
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
  if (!["linux", "darwin"].includes(process.platform)) return assert.equal(sys.cwds(), null, "on Windows and other systems it can't tell, so the caller changes nothing; macOS uses lsof (#849)");
  assert.equal(sys.cwds().get(process.pid), realpathSync(process.cwd()));
});

test("AC-842-2: the sweep takes only servers and watchers (and records of gone sessions): never a person's shell, editor helper or other process", async () => {
  const procs = {
    4040: { args: "-bash" }, 4041: { args: "/usr/share/code/code --type=extensionHost --token=abc123" }, 4042: { args: "sleep 100000" },
    4043: { args: "node /usr/lib/node_modules/typescript/lib/tsserver.js" }, 4044: { parent: 4040, args: "vim notes.md" },
    4045: { args: "node /x/node_modules/.bin/vite preview" }, 4046: { args: "sh -c wrangler dev --port 8787" }, 4047: { args: "python3 -m http.server 8000" },
  };
  const old = Object.fromEntries(Object.keys(procs).map((pid) => [pid, 5 * DAY]));
  const set = () => machine({ procs, cwds: Object.fromEntries(Object.keys(procs).map((pid) => [pid, (wt) => wt("pr-1")])), ages: old }).sys;
  const sweep = set();
  const r = await run(sweep, ["stop", "worktrees", "--yes"]);
  assert.equal(r.code, 0, r.out);
  assert.ok(gone(sweep, 4045, 4046, 4047), "the three servers");
  assert.ok(alive(sweep, 4040, 4041, 4042, 4043, 4044), "a shell, an editor's helper, a sleep, a language server and what the shell runs");
  assert.ok(!r.out.includes("-bash") && !r.out.includes("abc123"), r.out);
  const finishing = set();
  assert.equal((await run(finishing, ["stop", "worktrees", "--in", join(".claude", "worktrees", "pr-1"), "--yes"])).code, 0);
  assert.ok(gone(finishing, ...Object.keys(procs).map(Number)), "--in names the one worktree being finished: everything in it goes");
});

test("AC-842-2: the list shows a command's program and first word only, never its other arguments, and cuts a word with = at the =", async () => {
  const { sys } = machine({
    procs: { 4050: { args: "mytool --token=sk-secret-123 --port 1" }, 4051: { args: "/opt/bin/serve-it start supersecret" }, 4052: { args: "node /x/app.js --key=abc/def" }, 4053: { args: "run-it" } },
    cwds: { 4050: (wt) => wt("pr-5"), 4051: (wt) => wt("pr-5"), 4052: (wt) => wt("pr-5"), 4053: (wt) => wt("pr-5") },
  });
  const r = await run(sys, ["stop", "worktrees", "--in", join(".claude", "worktrees", "pr-5")]);
  assert.match(r.out, /\(4\):\n- pid 4050 · .* · pr-5 · mytool --token=… …\n- pid 4051 · .* · pr-5 · serve-it start …\n- pid 4052 · .* · pr-5 · node app\.js …\n- pid 4053 · .* · pr-5 · run-it\n/);
  assert.ok(!/secret|abc|sk-/.test(r.out), r.out);
});

test("AC-842-2: --in leaves what another live agent started in that worktree, and stops what the agent running it started", async () => {
  const OTHER = 510;
  const { sys } = machine({
    procs: { [OTHER]: { args: "/usr/local/bin/codex" }, 4060: { parent: OTHER, args: "node /x/mcp-server.js" }, 4061: { parent: 4060 }, 4062: { parent: AGENT }, 4063: {} },
    cwds: { 4060: (wt) => wt("pr-6"), 4061: (wt) => wt("pr-6"), 4062: (wt) => wt("pr-6"), 4063: (wt) => wt("pr-6") },
  });
  const r = await run(sys, ["stop", "worktrees", "--in", join(".claude", "worktrees", "pr-6"), "--yes"]);
  assert.equal(r.code, 0, r.out);
  assert.ok(alive(sys, OTHER, 4060, 4061), "another agent's children, and theirs");
  assert.ok(gone(sys, 4062, 4063), "this agent's own child and a process nobody owns");
  assert.ok(alive(sys, AGENT));
});
