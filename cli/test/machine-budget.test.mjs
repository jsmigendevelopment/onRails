// Tests for the machine budget (#843): the [machine] block of the profile, free RAM read portably, what preflight says, the check the
// loop runs before it starts a builder, a reviewer or a browser (machine.mjs), and the report /back, /afk and the retro read.
// Free RAM is always a fake reading here: no test depends on how much memory the machine running it has.
import { test } from "node:test";
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { check, main, pickPort, report } from "../../.agents/skills/ask/scripts/machine.mjs";
import { probe, render } from "../src/preflight.mjs";
import { DEFAULT_BUDGET, parseBudget, readBudget } from "../src/procs-store.mjs";
import { freeRamGb, parseMemAvailable } from "../src/procs-sys.mjs";
import { logger, put, safePath, tmp } from "./helpers.mjs";
import { HEALTHY, fakeSys, project } from "./preflight-fakes.mjs";
import * as procsFake from "./procs-fake.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const { repoFile } = procsFake;
const processRules = repoFile(".agents/skills/ask/references/agent-rules.md")
  .split("\n## Processes and machine budget\n")[1]?.split("\n## ")[0];

const MACHINE = fileURLToPath(new URL("../../.agents/skills/ask/scripts/machine.mjs", import.meta.url));
const BUDGET = { min_free_ram_gb: 5, max_parallel_previews: 2, review_ports: "4211-4254", from: "docs/profile.toml" };
// A fake sweep: records each procs.mjs call it is asked to make and answers with a line, so no real process is looked at.
const calls = [];
const fresh = (answers = {}) => {
  calls.length = 0;
  return async (argv) => { calls.push(argv.join(" ")); return (answers[argv.join(" ")] ?? `(${argv.join(" ")})`).split("\n"); };
};

test("AC-843-1: WHEN the profile has a [machine] block THEN its two numbers are read, the project's before the home one, and the template ships the defaults", () => {
  assert.deepEqual(parseBudget("[machine]\nmin_free_ram_gb = 6.5   # GB\nmax_parallel_previews = 3\n[sessions]\nprefer = \"cloud\"\n"), { min_free_ram_gb: 6.5, max_parallel_previews: 3, review_ports: DEFAULT_BUDGET.review_ports });
  assert.deepEqual(parseBudget("[machine]\nmin_free_ram_gb = lots\n"), DEFAULT_BUDGET, "a value that isn't a number takes the default");
  assert.deepEqual(parseBudget("[machine]\nmin_free_ram_gb = 0\nmax_parallel_previews = 0\n"), { min_free_ram_gb: 0, max_parallel_previews: 0, review_ports: DEFAULT_BUDGET.review_ports }, "0 turns a limit off");
  assert.equal(parseBudget("[workflow]\npause_hours = 2\n"), null);
  assert.equal(parseBudget("# [machine]\nmin_free_ram_gb = 9\n"), null, "a commented heading is no block");
  assert.deepEqual(parseBudget(repoFile(".agents/skills/idea/templates/profile.toml")), DEFAULT_BUDGET, "the template says what the code defaults to");
  const home = tmp("machine-home-"), root = project({ "docs/profile.toml": "[machine]\nmin_free_ram_gb = 7\n" });
  put(home, ".onrails/profile.toml", "[machine]\nmin_free_ram_gb = 3\nmax_parallel_previews = 1\n");
  assert.deepEqual(readBudget(root, home), { min_free_ram_gb: 7, max_parallel_previews: 2, review_ports: "4211-4254", from: "docs/profile.toml" });
  assert.deepEqual(readBudget(project(), home), { min_free_ram_gb: 3, max_parallel_previews: 1, review_ports: "4211-4254", from: "~/.onrails/profile.toml" });
  assert.deepEqual(readBudget(project(), tmp("machine-empty-home-")), { ...DEFAULT_BUDGET, from: "the defaults" });
});

test("AC-843-1: free RAM is MemAvailable on Linux and os.freemem anywhere else, and a missing reading falls back", () => {
  const meminfo = "MemTotal:       32768000 kB\nMemFree:          409600 kB\nMemAvailable:    8388608 kB\n";
  assert.equal(parseMemAvailable(meminfo), 8);
  assert.equal(parseMemAvailable("MemTotal: 1 kB\n"), null);
  assert.equal(parseMemAvailable(null), null);
  assert.equal(freeRamGb({ platform: "linux", read: () => meminfo, free: () => assert.fail("MemAvailable is there") }), 8);
  assert.equal(freeRamGb({ platform: "linux", read: () => null, free: () => 3 * 1024 ** 3 }), 3, "no /proc: os.freemem");
  assert.equal(freeRamGb({ platform: "linux", read: () => "MemTotal: 1 kB\n", free: () => 2 * 1024 ** 3 }), 2);
  assert.equal(freeRamGb({ platform: "darwin", read: () => assert.fail("macOS has no /proc"), free: () => 1.5 * 1024 ** 3 }), 1.5);
  assert.equal(freeRamGb({ platform: "win32", read: () => assert.fail("Windows has no /proc"), free: () => 6 * 1024 ** 3 }), 6);
});

test("AC-843-1: preflight prints free RAM next to the budget, and says \"below the budget\" when it is under", async () => {
  const home = tmp("machine-preflight-home-");
  const run = async (files, free) => {
    const report = await probe(project(files), { ...fakeSys({ answers: HEALTHY }), home, freeRamGb: () => free });
    return { report, text: render(report) };
  };
  const block = { "docs/profile.toml": "[machine]\nmin_free_ram_gb = 5\n" };
  const low = await run(block, 3.24);
  assert.match(low.text, /^Machine: 3\.2 GB free; the budget is 5 GB \(docs\/profile\.toml\): below the budget\. Stop what's left running \(`node \.agents\/skills\/ask\/scripts\/machine\.mjs check`\)/m);
  assert.equal(low.report.machine.below, true);
  assert.equal(low.report.ok, low.report.results.every((r) => r.status !== "fix" && r.status !== "blocked"), "a low machine is a line, never a failed row");
  const fine = await run(block, 12);
  assert.match(fine.text, /^Machine: 12 GB free; the budget is 5 GB \(docs\/profile\.toml\)\.$/m);
  assert.ok(!fine.text.includes("below the budget"));
  const none = await run({}, 0.1);
  assert.equal(none.report.machine, null);
  assert.ok(!none.text.includes("Machine:"), "no [machine] block, no line");
});

test("AC-843-2: WHEN free RAM is under the budget THEN the sweep and `stop stale` run first, and if it is still under it says wait with the number and starts nothing", async () => {
  const readings = [2.04, 2.04];
  const sweep = fresh({ "stop worktrees": "Nothing is running in this repo's worktrees." });
  const verdict = await check({ budget: BUDGET, free: () => readings.shift(), kind: "builder", sweep });
  assert.deepEqual(calls, ["stop worktrees", "stop stale"], "the worktree sweep first, then the stale records");
  assert.equal(verdict.go, false);
  assert.equal(verdict.say, "wait: 2.0 GB free, the budget is 5.0 GB (docs/profile.toml). Start no builder now (check again in a few minutes).");
  assert.deepEqual(verdict.ran, ["Nothing is running in this repo's worktrees.", "(stop stale)"]);
  const less = await check({ budget: BUDGET, free: () => 2, kind: "reviewer", running: 1, sweep: fresh() });
  assert.match(less.say, /^run fewer: 2\.0 GB free, the budget is 5\.0 GB .*Start no reviewer now \(1 running: let one finish first\)\.$/);
});

test("AC-843-2: the sweep frees enough, or is not needed, or is passed --yes on Full, or the limit is off", async () => {
  const readings = [2, 6.1];
  const freed = await check({ budget: BUDGET, free: () => readings.shift(), sweep: fresh() });
  assert.equal(freed.go, true);
  assert.match(freed.say, /^ok: 6\.1 GB free, the budget is 5\.0 GB \(docs\/profile\.toml\)\. A builder can start\.$/);
  await check({ budget: BUDGET, free: () => 9, sweep: fresh() });
  assert.deepEqual(calls, [], "plenty free: nothing is stopped");
  await check({ budget: BUDGET, free: () => 1, yes: true, sweep: fresh() });
  assert.deepEqual(calls, ["stop worktrees --yes", "stop stale"], "On Full the worktree sweep takes --yes");
  await check({ budget: BUDGET, free: () => 1, sweep: fresh() });
  assert.equal(calls[0], "stop worktrees", "below Full it only lists");
  assert.equal((await check({ budget: { ...BUDGET, min_free_ram_gb: 0 }, free: () => 0.1, sweep: fresh() })).go, true, "0 turns the RAM limit off");
  assert.deepEqual(calls, []);
});

test("AC-843-3: WHEN more reviewers or browser checks than max_parallel_previews would run THEN the next one waits, in one line", async () => {
  const plenty = { budget: BUDGET, free: () => 20, sweep: fresh() };
  for (const kind of ["reviewer", "browser"]) {
    const full = await check({ ...plenty, kind, running: 2 });
    assert.equal(full.go, false);
    assert.equal(full.say, "wait: 2 reviewers or browser checks are running, and max_parallel_previews is 2 (docs/profile.toml). Start the next when one ends.");
    assert.ok(!full.say.includes("\n"), "one line");
    assert.equal((await check({ ...plenty, kind, running: 1 })).go, true);
  }
  assert.equal((await check({ ...plenty, kind: "builder", running: 9 })).go, true, "a builder starts no preview");
  assert.equal((await check({ ...plenty, kind: "reviewer", running: 9, budget: { ...BUDGET, max_parallel_previews: 0 } })).go, true, "0 turns the limit off");
});

test("AC-843-2: the real script, run in a project: wait and exit 1 under an impossible budget, ok and exit 0 with the limits off, a bad flag exits 2", () => {
  const home = tmp("machine-run-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const run = (profile, ...args) => spawnSync(process.execPath, [MACHINE, ...args], { cwd: project({ "docs/profile.toml": profile }), env, encoding: "utf8", timeout: 60_000 });
  const wait = run("[machine]\nmin_free_ram_gb = 999999\n", "check", "--kind", "builder");
  assert.equal(wait.status, 1, wait.stdout + wait.stderr);
  assert.match(wait.stdout, /^wait: [\d.]+ GB free, the budget is 999999\.0 GB \(docs\/profile\.toml\)\. Start no builder now/m);
  const ok = run("[machine]\nmin_free_ram_gb = 0\nmax_parallel_previews = 0\n", "check", "--kind", "reviewer", "--running", "9", "--json");
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(JSON.parse(ok.stdout).go, true);
  assert.equal(run("", "check", "--kind", "robot").status, 2);
  assert.equal(run("", "check", "--running", "-1").status, 2);
  assert.equal(run("", "start").status, 2);
});

test("AC-843-5: WHEN /back, /afk or the retro reports THEN free RAM and each leftover are named, and a leftover is a retro finding", async () => {
  const mem = { budget: { ...BUDGET, min_free_ram_gb: 4 }, free: () => 3.14 };
  const left = await report({ ...mem, sweep: fresh({ list: "Registered background processes (2):\n- p1\n- p2", "stop worktrees": "Running in /r/.claude/worktrees/x (1):" }) });
  assert.deepEqual(calls, ["list", "stop worktrees"], "the sweep is only listed: no --yes");
  assert.match(left[0], /^Machine: 3\.1 GB free; the budget is 4 GB \(docs\/profile\.toml\): below the budget\./);
  assert.match(left.at(-1), /^Leftovers: 3\. Each one is a retro finding\./, "2 registered (from their heading) and 1 in a worktree (from its own)");
  const clean = await report({ ...mem, free: () => 20, sweep: fresh({ list: "Nothing registered is running.", "stop worktrees": "Nothing is running in this repo's worktrees, older than 3 h." }) });
  assert.equal(clean.at(-1), "Leftovers: none.");
  const out = logger();
  assert.equal(await main(["report"], { ...mem, sweep: fresh(), log: out }), 0);
  assert.match(out.text(), /^Machine: 3\.1 GB free/m);
});

test("AC-843-4: WHEN a reviewer needs a port THEN it takes one from the pool in the profile (default 4211 to 4254) that nothing listens on, and the qa skill and the review brief say so", async () => {
  assert.equal(parseBudget("[machine]\nreview_ports = \"5000-5009\"\n").review_ports, "5000-5009");
  for (const bad of ["abc", "5009-5000", "80-90", "5000-70000", "5000"]) assert.equal(parseBudget(`[machine]\nreview_ports = "${bad}"\n`).review_ports, "4211-4254", bad);
  const taken = new Set([4211, 4212, 4254]);
  const free = async (port) => !taken.has(port);
  assert.equal(await pickPort("4211-4254", { free, start: 0 }), 4213, "counting up from the start of the pool, past what is taken");
  assert.equal(await pickPort("4211-4254", { free, start: 0.999 }), 4213, "wrapping round the end of the pool");
  assert.equal(await pickPort("4211-4212", { free, start: 0.5 }), null, "none free");
  const real = await pickPort("4211-4254");
  assert.ok(real >= 4211 && real <= 4254, "a real bind on 127.0.0.1 finds a port in the pool, or this machine has all 44 busy");
  const out = logger();
  assert.equal(await main(["port"], { budget: { ...BUDGET, review_ports: "5000-5009" }, pick: async (pool) => Number(pool.slice(0, 4)) + 1, log: out }), 0);
  assert.equal(out.text(), "5001");
  const none = logger();
  assert.equal(await main(["port"], { budget: BUDGET, pick: async () => null, log: none }), 1);
  assert.match(none.text(), /^wait: no port is free in the review pool 4211-4254 \(review_ports, docs\/profile\.toml\)\. Start no preview now\.$/);
  assert.match(repoFile(".agents/skills/qa/references/pre-merge.md"), /`<free>` is a port from the review pool: `node \.agents\/skills\/ask\/scripts\/machine\.mjs port` prints one/);
  assert.match(coordinateText(), /Every reviewer's brief says the same, takes its preview port from the pool \(`machine\.mjs port`\)/);
  assert.match(repoFile(".agents/skills/idea/templates/profile.toml"), /^review_ports = "4211-4254"/m);
});

test("AC-843-6: WHEN the session starts THEN the hook names the servers left in this repo's worktrees for over 3 hours, with the command to clear them, and stops nothing", async () => {
  const sys = procsFake.fakeSys({ procs: { 4001: { args: "node /x/vite.js preview --port 4211" }, 4002: { args: "node /x/vite.js preview" }, 4003: {} }, git: procsFake.inRepo("") });
  const wt = (name) => join(realpathSync(sys.cwd), ".claude", "worktrees", name);
  sys.cwds = () => new Map([[4001, wt("pr-1")], [4002, wt("pr-2")], [4003, wt("pr-1")]]);
  sys.ages = (pids) => new Map(pids.map((pid) => [pid, pid === 4002 ? 3600 : 2 * 24 * 3600]));
  const { out } = await procsFake.run(sys, ["session-start"]);
  assert.match(out, /^### Processes left in worktrees \(the process registry\)\n- pid 4001 · 2d 0h · 2 MB · pr-1 · node vite\.js …\nEach runs in one of this repo's worktrees and is older than 3 hours\. Clear them with `node \.agents\/skills\/ask\/scripts\/procs\.mjs stop worktrees` \(add --yes on Full\)/);
  assert.ok(!out.includes("4002") && !out.includes("4003"), "one an hour old, and a process that is no server, are not named");
  assert.deepEqual(procsFake.signals(sys), [], "the hook only names them");
  const bare = procsFake.fakeSys({ git: procsFake.inRepo("") });
  assert.equal((await procsFake.run(bare, ["session-start"])).out, "", "where processes run can't be read here: nothing is said");
});

test("AC-843-8: the build, qa and coordinate skills stop a worktree's processes before it is removed, each with its On Full branch and the \"can't tell\" clause", () => {
  for (const skill of ["build", "qa", "coordinate"]) {
    // #2586: qa's review server and worktree steps live in its before-merge reference.
    const text = skill === "coordinate" ? coordinateText() : repoFile(skill === "qa" ? ".agents/skills/qa/references/pre-merge.md" : `.agents/skills/${skill}/SKILL.md`);
    const step = text.split("\n").find((l) => l.includes("procs.mjs stop worktrees --in <worktree>"));
    assert.ok(step, `${skill} names the command`);
    assert.match(step, /On Full, add `--yes`\. Below Full, it lists first and stops nothing until the person says yes\. It says it can't tell where processes run \(macOS, Windows\)\? Say so and go on with the removal\./, skill);
  }
  assert.match(repoFile(".agents/skills/qa/references/pre-merge.md"), /Stop it in the step that took the last screenshot or ran the last check that needed it/, "a reviewer's server goes in the same step");
  assert.match(coordinateText(), /Every reviewer's brief says the same, takes its preview port from the pool \(`machine\.mjs port`\), and tells it to stop its own server \(`procs\.mjs stop <id>`\) in the step that took its screenshots/);
  assert.match(processRules, /Say so and go on with the removal\./);
  // #2678: the resource ladder lives in ask/references/resources.md, which the entry's trigger loads.
  assert.match(repoFile(".agents/skills/ask/SKILL.md"), /Load `references\/resources\.md` now/);
  assert.match(repoFile(".agents/skills/ask/references/resources.md"), /It says it can't tell where processes run \(macOS, Windows\)\? Say so and go on with the removal\./);
});

test("AC-843-2: the coordinator, the builder and the rule start nothing without the budget check, and On Full never ask", () => {
  const coordinate = coordinateText().split("\n").find((l) => l.includes("**The machine budget**")) ?? "";
  assert.match(coordinate, /machine\.mjs check --kind <builder\|reviewer\|browser> --running/);
  assert.match(coordinate, /`wait` or `run fewer`/);
  assert.match(coordinate, /On Full, add `--yes` and never ask\. Below Full/);
  assert.match(repoFile(".agents/skills/build/SKILL.md"), /machine\.mjs check --kind builder` \(add `--yes` on Full, and never ask\)/);
  assert.match(repoFile("AGENTS.md"), /^15\. .*\.agents\/skills\/ask\/references\/agent-rules\.md#processes-and-machine-budget\)/m);
  assert.match(processRules, /machine\.mjs check --kind <builder\|reviewer\|browser>.*On Full, add `--yes` and never ask\./);
});

test("AC-843-5: /back, the end of /afk and the retro each run the report", () => {
  for (const [skill, near] of [["back", "Still running, and free RAM"], ["back", "Add the machine"], ["afk/references/overnight", "report what is left and the machine"]]) {
    // #2579: afk's hard stop lives in references/overnight.md.
    const line = repoFile(`.agents/skills/${skill}${skill.includes("/") ? "" : "/SKILL"}.md`).split("\n").find((l) => l.includes(near)) ?? "";
    assert.match(line, /machine\.mjs report/, `${skill}: ${near}`);
    assert.match(line, /retro|finding/, `${skill}: a leftover is a finding`);
  }
});

test("AC-843-6: WHEN the leftovers scan throws THEN the session-start hook still lists the stale processes, as main did, and exits 0", async () => {
  const sys = procsFake.fakeSys({ procs: { 4000: {}, 4001: { args: "node /x/vite.js preview" } }, git: procsFake.inRepo("") });
  procsFake.seed(sys, { id: "pold1", pid: 4000, start: "start-4000", command: "pnpm dev" });
  sys.cwds = () => { throw new Error("the process table can't be read"); };
  const { code, out } = await procsFake.run(sys, ["session-start"]);
  assert.equal(code, 0);
  assert.match(out, /^### Background processes left running \(the process registry\)\n- pold1 · pnpm dev · 3d 0h · its owner session is gone\n/);
  assert.ok(!out.includes("Processes left in worktrees"), "the scan that threw adds nothing");
  const both = procsFake.fakeSys({ procs: { 4000: {}, 4001: { args: "node /x/vite.js preview" } }, git: procsFake.inRepo("") });
  procsFake.seed(both, { id: "pold1", pid: 4000, start: "start-4000", command: "pnpm dev" });
  both.cwds = () => new Map([[4001, join(realpathSync(both.cwd), ".claude", "worktrees", "pr-1")]]);
  both.ages = (pids) => new Map(pids.map((pid) => [pid, 2 * 24 * 3600]));
  const text = (await procsFake.run(both, ["session-start"])).out;
  assert.ok(text.indexOf("### Background processes left running") < text.indexOf("### Processes left in worktrees"), "the stale list comes first, then the leftovers");
});

test("AC-843-2: free RAM just under the budget is never printed as equal to it", async () => {
  const sweep = async () => [];
  const say = (await check({ budget: BUDGET, free: () => 4.96, sweep })).say;
  assert.match(say, /^wait: 4\.9 GB free, the budget is 5\.0 GB /, "4.96 is cut down to 4.9, not rounded up to 5.0");
  assert.match((await check({ budget: { ...BUDGET, min_free_ram_gb: 3.95 }, free: () => 3.94, sweep })).say, /^wait: 3\.9 GB free, the budget is 3\.95 GB /, "a budget with two decimals prints both");
  assert.match((await check({ budget: BUDGET, free: () => 5, sweep })).say, /^ok: 5\.0 GB free, the budget is 5\.0 GB /, "exactly at the budget is ok");
  assert.match((await check({ budget: BUDGET, free: () => 4.1, sweep })).say, /^wait: 4\.1 GB free/, "a short decimal prints as it is");
  assert.match((await report({ budget: { ...BUDGET, min_free_ram_gb: 4 }, free: () => 3.96, sweep: fresh() }))[0], /^Machine: 3\.9 GB free; the budget is 4 GB .*below the budget/);
});

test("AC-843-1: WHEN the loop runs machine.mjs or preflight from a subfolder THEN the repo's docs/profile.toml is read, not the home profile", () => {
  const home = tmp("machine-sub-home-"), root = project({ "docs/profile.toml": "[machine]\nmin_free_ram_gb = 7\n", "apps/web/src/x.txt": "x\n" });
  put(home, ".onrails/profile.toml", "[machine]\nmin_free_ram_gb = 3\n");
  const want = { min_free_ram_gb: 7, max_parallel_previews: 2, review_ports: "4211-4254", from: "docs/profile.toml" };
  put(root, ".git/HEAD", "ref: refs/heads/main\n");
  assert.deepEqual(readBudget(join(root, "apps", "web", "src"), home), want, "from three folders down");
  assert.deepEqual(readBudget(root, home), want);
  const loose = project({ "docs/profile.toml": "[machine]\nmin_free_ram_gb = 7\n", "apps/web/x.txt": "x\n" });
  assert.equal(readBudget(join(loose, "apps", "web"), home).from, "~/.onrails/profile.toml", "no .git above: the folder it was given, as before");
  const worktree = project({ "docs/profile.toml": "[machine]\nmin_free_ram_gb = 7\n", ".git": "gitdir: /elsewhere/.git/worktrees/w\n", "src/x.txt": "x\n" });
  assert.deepEqual(readBudget(join(worktree, "src"), home), want, "a worktree's .git is a file");
  // The real script, from a subfolder; the RAM limit is off so nothing is swept.
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const live = project({ "docs/profile.toml": "[machine]\nmin_free_ram_gb = 0\nmax_parallel_previews = 5\n", ".git/HEAD": "ref: refs/heads/main\n", "apps/web/x.txt": "x\n" });
  const out = spawnSync(process.execPath, [MACHINE, "check", "--json"], { cwd: join(live, "apps", "web"), env, encoding: "utf8", timeout: 60_000 });
  assert.equal(JSON.parse(out.stdout).budget.max_parallel_previews, 5, out.stdout + out.stderr);
});
