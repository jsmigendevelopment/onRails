// The kit gate's quiet wait (#1257) and its --caller (#1627), moved out of kit-gate.test.mjs unchanged (#1633).
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { test } from "node:test";
import { loopJobs } from "../../.agents/skills/coordinate/scripts/gate.mjs";
import { spawnSync } from "./child.mjs";
import { put, read, safeEnv, tmp } from "./helpers.mjs";
import { LINUX, fail, fixture, pass, run, runWith } from "./kit-gate-fixture.mjs";

test("AC-1257-1: a busy machine gives GATE NOT QUIET with the jobs it saw, exit 3 and no test run", LINUX, () => {
  const busy = fixture({ quiet: '{ list: async () => ["101 claude", "202 test run"], seconds: 0 }' });
  let result = run(busy);
  assert.equal(result.stdout, `GATE NOT QUIET ${busy.sha} machine not quiet: 2 loop jobs (101 claude, 202 test run)\n`);
  assert.equal(result.status, 3, result.stderr);
  assert.match(result.stderr, /^Load average at start: \S+ \S+ \S+$/m);
  assert.match(result.stderr, /^Loop jobs running: 101 claude, 202 test run\. Waiting up to 0 s for them to end\.$/m);
  assert.doesNotMatch(result.stderr, /fixture|\[CLI tests\]/);
  assert.deepEqual(readdirSync(busy.parent), []);

  const unlisted = fixture({ quiet: "{ list: async () => null, seconds: 0 }" });
  result = run(unlisted);
  assert.equal(result.stdout, `GATE NOT QUIET ${unlisted.sha} machine not quiet: its processes can't be listed\n`);
  assert.equal(result.status, 3, result.stderr);
});

test("AC-1257-1: the gate waits for loop jobs to end, then runs", LINUX, () => {
  const f = fixture({ quiet: '{ list: async () => (globalThis.polls = (globalThis.polls ?? 0) + 1) < 3 ? ["7 codex"] : [], seconds: 20, pollMs: 10 }' });
  const result = run(f);
  pass(f, result);
  assert.equal(result.stderr.match(/^Loop jobs running: 7 codex\./gm).length, 1);
  assert.match(result.stderr, /^No other loop job is running\.$/m);
});

test("AC-1257-2: a quiet machine runs the gate and logs the load average at the start", LINUX, () => {
  const f = fixture();
  const result = run(f);
  pass(f, result);
  assert.match(result.stderr, /^Load average at start: \d+\.\d\d \d+\.\d\d \d+\.\d\d$/m);
  assert.ok(result.stderr.indexOf("Load average at start") < result.stderr.indexOf("fixture head bundle"));
});

const failing = (count) => `import { test } from "node:test";
${Array.from({ length: count }, (_, i) => `test("broken ${i}", () => { throw new Error("broken"); });`).join("\n")}`;

test("AC-1257-3: more than 5 new failures ask for a whole quiet re-run and run no file alone", LINUX, () => {
  const f = fixture({ files: { "cli/test/failure.test.mjs": failing(6) } });
  const result = run(f);
  fail(f, result, /more than 5 failures: a whole quiet re-run is needed/);
  assert.match(result.stderr, /^Failures: 6 new, more than 5: no file runs again alone; a whole quiet re-run is needed\.$/m);
  assert.doesNotMatch(result.stderr, /alone:/);
});

test("AC-1257-3: up to 5 new failures run each failing file alone, and passing alone never clears a failure", LINUX, () => {
  // Fails in the full run only: the first run leaves a mark in the gate's private run folder, which every step shares.
  // Each step's HOME is <run>/step-<n>/home, so the run folder is two levels up.
  const flaky = `import { existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
test("flaky example", () => {
  const seen = join(dirname(dirname(homedir())), "flaky-seen");
  if (existsSync(seen)) return;
  writeFileSync(seen, "");
  throw new Error("first run only");
});`;
  const f = fixture({ files: { "cli/test/failure.test.mjs": failing(2), "evals/test/flaky.test.mjs": flaky } });
  const result = run(f);
  fail(f, result, /broken 0, .*broken 1, .*flaky example$/m);
  assert.doesNotMatch(result.stdout, /re-run/);
  assert.match(result.stderr, /^Failures: 3 new: each failing file runs again alone, for the record\. The gate still fails\.$/m);
  assert.match(result.stderr, /^failed alone: cli\/test\/failure\.test\.mjs$/m);
  assert.match(result.stderr, /^passed alone: evals\/test\/flaky\.test\.mjs$/m);
  assert.equal(result.stderr.match(/^(?:passed|failed) alone: /gm).length, 2, "each file once, however many of its tests failed");
});

test("loopJobs names agents and test runs by kind, and skips the gate's own ancestors and descendants", () => {
  const rows = [
    { pid: 1, ppid: 0, args: "/sbin/init" },
    { pid: 10, ppid: 1, args: "/usr/local/bin/claude --print secret prompt" },
    { pid: 11, ppid: 10, args: "node /home/u/gate.mjs abc" },
    { pid: 12, ppid: 11, args: "node --test cli/test/a.test.mjs" },
    { pid: 20, ppid: 1, args: "node /opt/codex.js exec" },
    { pid: 21, ppid: 1, args: "node --require ./x.mjs --test test/a.test.mjs" },
    { pid: 22, ppid: 1, args: "npm run test" },
    { pid: 23, ppid: 1, args: "/usr/bin/pnpm check" },
    { pid: 24, ppid: 1, args: "vim notes-about-claude.txt" },
    { pid: 25, ppid: 1, args: "node server.mjs --testing" },
  ];
  assert.deepEqual(loopJobs(rows, 11), ["20 codex.js", "21 test run", "22 test run", "23 test run"]);
  assert.deepEqual(loopJobs(rows, 12), ["20 codex.js", "21 test run", "22 test run", "23 test run"]);
  assert.deepEqual(loopJobs(rows, 99), ["10 claude", "12 test run", "20 codex.js", "21 test run", "22 test run", "23 test run"]);
  assert.ok(loopJobs(rows, 99).every((job) => !/secret|prompt|\//.test(job)));
});

// #1627: a detached gate's parent is PID 1, so it can't walk up to the coordinator that started it. --caller names it.
const DETACHED = [
  { pid: 1, ppid: 0, args: "/sbin/init" },
  { pid: 50, ppid: 1, args: "/usr/local/bin/codex" },
  { pid: 100, ppid: 50, args: "/usr/local/bin/claude --print secret prompt" },
  { pid: 101, ppid: 100, args: "/bin/bash -c node procs.mjs start" },
  { pid: 200, ppid: 1, args: "node /home/u/gate.mjs abc --caller 100" },
];
const table = (rows) => `{ rows: async () => (${JSON.stringify(rows)}), seconds: 0 }`;

test("AC-1627-1: loopJobs leaves out a detached gate's caller and the caller's ancestors", () => {
  assert.deepEqual(loopJobs(DETACHED, 200), ["50 codex", "100 claude"], "without a caller, the coordinator counts");
  assert.deepEqual(loopJobs(DETACHED, 200, 100), []);
  assert.deepEqual(loopJobs(DETACHED, 200, 777), ["50 codex", "100 claude"], "a caller that isn't running leaves nothing out");
});

test("AC-1627-2: with a caller, another session's agent and the caller's own test run still count", () => {
  const other = [...DETACHED, { pid: 300, ppid: 1, args: "/usr/local/bin/claude" }];
  assert.deepEqual(loopJobs(other, 200, 100), ["300 claude"]);
  const child = [...DETACHED, { pid: 102, ppid: 101, args: "node --test cli/test/a.test.mjs" }];
  assert.deepEqual(loopJobs(child, 200, 100), ["102 test run"], "the caller's descendants are not left out");
});

test("AC-1627-1: a detached gate given --caller runs while the coordinator that started it is still running", LINUX, () => {
  const f = fixture({ quiet: table(DETACHED) });
  pass(f, runWith(f, "--caller", "100"));
});

test("AC-1627-2: with --caller, another session's agent or the caller's own test run keeps the gate from going quiet", LINUX, () => {
  const other = fixture({ quiet: table([...DETACHED, { pid: 300, ppid: 1, args: "claude" }]) });
  let result = runWith(other, "--caller", "100");
  assert.equal(result.stdout, `GATE NOT QUIET ${other.sha} machine not quiet: 1 loop jobs (300 claude)\n`);
  assert.equal(result.status, 3, result.stderr);
  const child = fixture({ quiet: table([...DETACHED, { pid: 102, ppid: 100, args: "npm test" }]) });
  result = runWith(child, "--caller", "100");
  assert.equal(result.stdout, `GATE NOT QUIET ${child.sha} machine not quiet: 1 loop jobs (102 test run)\n`);
  assert.equal(result.status, 3, result.stderr);
});

test("#1627: a --caller that isn't running leaves nothing out, and the gate says so", LINUX, () => {
  const f = fixture({ quiet: table(DETACHED) });
  const result = runWith(f, "--caller", "777");
  assert.equal(result.stdout, `GATE NOT QUIET ${f.sha} machine not quiet: 2 loop jobs (50 codex, 100 claude)\n`);
  assert.equal(result.status, 3, result.stderr);
  assert.equal(result.stderr.match(/^Caller 777 isn't running, so the gate leaves nothing out for it\.$/gm)?.length, 1);
});

test("#1627: a --caller that isn't a decimal pid above 1 prints the usage, exits 2 and gives no verdict", LINUX, () => {
  const f = fixture();
  for (const args of [["--caller"], ["--caller", "abc"], ["--caller", "1"], ["--caller", "0"], ["--caller", "-5"], ["--caller", "12x"],
    ["--caller", "100", "--caller", "100"]]) {
    const result = runWith(f, ...args);
    assert.equal(result.status, 2, `${args.join(" ")}: ${result.stderr}`);
    assert.equal(result.stdout, "", args.join(" "));
    assert.equal(result.stderr, "usage: gate.mjs <sha> [--person-asked] [--caller <pid>]\n", args.join(" "));
  }
  assert.deepEqual(readdirSync(f.parent), []);
});

test("#1627: coordinate step 6.1 says to run the gate attached, and a detached run passes --caller $PPID", () => {
  const skill = read(fileURLToPath(new URL("../../", import.meta.url)), ".agents/skills/coordinate/SKILL.md");
  const kitGate = skill.split("\n").find((line) => line.includes("**On a kit gate machine approved for unfenced checks,**"));
  assert.match(kitGate, /Run it in the foreground, or in the shell tool's own background\./);
  assert.match(kitGate, /A detached run \(`procs\.mjs start`, `setsid -f` or `nohup … &`\) adds `--caller \$PPID`/);
  assert.match(kitGate, /anything the caller started still counts/);
});

test("AC-1257-4: coordinate step 6.1 says the gate runs on a quiet machine and caps the loop's jobs", () => {
  const skill = read(fileURLToPath(new URL("../../", import.meta.url)), ".agents/skills/coordinate/SKILL.md");
  const kitGate = skill.split("\n").find((line) => line.includes("**On a kit gate machine approved for unfenced checks,**"));
  assert.ok(kitGate, "step 6.1.3 names the kit gate machine");
  assert.match(kitGate, /The gate runs on a quiet machine/);
  assert.match(kitGate, /waits up to 30 minutes for every other loop job/);
  assert.match(kitGate, /While the gate holds the lock, the loop starts no job on this machine: before starting one, `flock -n \/var\/tmp true` must exit 0/);
  assert.match(kitGate, /the machine holds at most 4 jobs at once/);
  assert.match(kitGate, /a failure stays a failure, and only the baseline excuses one/);
  const notQuiet = skill.split("\n").find((line) => line.includes("**`GATE NOT QUIET <sha>"));
  assert.ok(notQuiet, "step 6.1.1 names the GATE NOT QUIET verdict");
  assert.match(notQuiet, /exit 3\*\* \(#1257\)/);
  assert.match(notQuiet, /post no `Checks:` line/);
  assert.match(notQuiet, /run the gate again next sweep/);
});

// #1633: the tests above inject a process table. This one reads the real one, from a scan started through `setsid -f`
// by a stand-in coordinator (a script named claude, so its row is an agent's), as coordinate step 6.1's detached run.
const SCAN = (gate) => `import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { loopJobs, processRows } from ${JSON.stringify(gate)};
const [out, caller] = process.argv.slice(2);
const coordinator = Number(readFileSync(out + ".pid", "utf8"));
const rows = await processRows();
writeFileSync(out + ".part", JSON.stringify({
  ppid: process.ppid, seen: rows?.some((row) => row.pid === coordinator) ?? false,
  jobs: rows && loopJobs(rows, process.pid, caller === undefined ? undefined : Number(caller)),
}));
renameSync(out + ".part", out);
`;
const COORDINATOR = `node=$1 scan=$2 out=$3
printf '%s' "$$" >"$out.pid"
if [ "\${4:-}" = --caller ]; then setsid -f "$node" "$scan" "$out" "$$"; else setsid -f "$node" "$scan" "$out"; fi
tries=0
while [ ! -s "$out" ]; do
  tries=$((tries + 1)); [ "$tries" -gt 400 ] && exit 1
  sleep 0.05
done
`;

test("AC-1633-1: a scan run detached through setsid -f leaves out its --caller on the real process table, and counts it without one", LINUX, () => {
  const dir = tmp("onrails-kit-gate-detached-");
  put(dir, "scan.mjs", SCAN(new URL("../../.agents/skills/coordinate/scripts/gate.mjs", import.meta.url).href));
  const coordinator = join(dir, "claude"); // a stand-in in the test's own temp folder, never the claude next to node
  put(dir, "claude", COORDINATOR);
  const scan = (name, ...caller) => {
    const out = join(dir, name);
    const result = spawnSync("/bin/sh", [coordinator, process.execPath, join(dir, "scan.mjs"), out, ...caller], {
      encoding: "utf8", env: safeEnv(), timeout: 25_000,
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return { coordinator: Number(read(dir, `${name}.pid`)), ...JSON.parse(read(dir, name)) };
  };
  const left = scan("with-caller", "--caller");
  assert.ok(left.coordinator > 1);
  assert.notEqual(left.ppid, left.coordinator, "the scan is detached: its parent isn't the coordinator");
  assert.ok(left.seen, "the real process table lists the coordinator");
  assert.ok(Array.isArray(left.jobs));
  assert.deepEqual(left.jobs.filter((job) => job.startsWith(`${left.coordinator} `)), [], "the --caller isn't a loop job");
  const counted = scan("without-caller");
  assert.notEqual(counted.ppid, counted.coordinator);
  assert.ok(counted.seen);
  assert.ok(counted.jobs.includes(`${counted.coordinator} claude`), `without --caller the coordinator counts: ${counted.jobs}`);
});
