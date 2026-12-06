import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { loopJobs } from "../../.agents/skills/coordinate/scripts/gate.mjs";
import { execFileSync, spawn, spawnSync } from "./child.mjs";
import { fake, put, read, safeEnv, tmp } from "./helpers.mjs";

const SCRIPTS = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts", import.meta.url));
const LINUX = { skip: process.platform !== "linux" && "the kit gate uses Linux flock", timeout: 30_000 };
const GIT = "/usr/bin/git";
const MARKERS = [".git", ".agents", ".codex"];
const GATE_OPTIONS = { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 25_000, maxBuffer: 2 * 1024 * 1024 };

const CHECK = `
import assert from "node:assert/strict";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { env } from "node:process";
export function check(step) {
  const { HOME, TMPDIR, XDG_CACHE_HOME, TMP, TEMP, GATE_FIXTURE_TOKEN } = env;
  assert.equal(TMP, TMPDIR);
  assert.equal(TEMP, TMPDIR);
  const gate = dirname(dirname(TMPDIR));
  assert.match(gate, /[\\/]onrails-gate-/);
  for (const dir of [TMPDIR, HOME, XDG_CACHE_HOME, gate]) {
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    for (const marker of [".git", ".agents", ".codex"]) assert.equal(existsSync(join(dir, marker)), false);
  }
  assert.equal(process.umask(), 0o022);
  assert.equal(GATE_FIXTURE_TOKEN, undefined);
  writeFileSync(join(TMPDIR, "probe"), "");
  assert.equal(statSync(join(TMPDIR, "probe")).mode & 0o777, 0o644);
  process.stdout.write("fixture " + step + "\\n");
}
`;

const git = (dir, ...args) => execFileSync(GIT, args, {
  cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: safeEnv({
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Gate fixture", GIT_AUTHOR_EMAIL: "gate@example.invalid",
    GIT_COMMITTER_NAME: "Gate fixture", GIT_COMMITTER_EMAIL: "gate@example.invalid",
  }),
}).trim();

function snapshot(dir, parent) {
  git(dir, "add", "-A");
  return git(dir, "commit-tree", git(dir, "write-tree"), "-m", "gate fixture", ...(parent ? ["-p", parent] : []));
}

function fixtureRoot() {
  const root = tmp("onrails-kit-gate-");
  const shared = realpathSync("/tmp"), parent = realpathSync(dirname(root));
  if (parent !== shared && !parent.startsWith(shared + sep)) return root;
  const previous = process.env.TMPDIR;
  try {
    process.env.TMPDIR = "/var/tmp";
    return tmp("onrails-kit-gate-");
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
}

// #1257: by default a fixture's gate sees no other loop job, as the real test run around it would count as one.
const QUIET = "{ list: async () => [] }";

function fixture({ files = {}, baseline = {}, lock, quiet = QUIET } = {}) {
  const root = fixtureRoot();
  const dir = join(root, "source"), parent = join(root, "runs"), callerTemp = join(root, "caller-temp");
  const home = join(root, "caller-home"), bin = join(root, "bin");
  for (const path of [dir, parent, home, callerTemp]) mkdirSync(path, { mode: 0o700 });
  lock ??= join(root, "lock");
  if (!existsSync(lock)) mkdirSync(lock);
  const scripts = join(root, "runner", "scripts");
  mkdirSync(scripts, { recursive: true });
  for (const name of ["gate.mjs", "gate-tests.mjs", "gate-process.mjs", "stop-switch.mjs"]) cpSync(join(SCRIPTS, name), join(scripts, name));
  put(root, "runner/references/gate-baseline.json", JSON.stringify(baseline));
  put(root, "runner/run.mjs", `import { main } from "./scripts/gate.mjs";
process.exitCode = await main(process.argv.slice(2), { lockDirectory: ${JSON.stringify(lock)}, quiet: ${quiet} });`);
  git(dir, "init", "-q", "-b", "main");
  const baseFiles = {
    ".gitignore": "cli/kit/\nignored.txt\n",
    "docs/stack.md": "- **Loop:** on\n",
    "package.json": '{"type":"module"}',
    "cli/package.json": JSON.stringify({ type: "module", scripts: {
      bundle: "node bundle.mjs", "bundle:check": "node ../scripts/check.mjs bundle-check",
      "versions:check": "node ../scripts/check.mjs versions-check", "readme:check": "node ../scripts/check.mjs readme-check",
    } }),
    "cli/bundle.mjs": 'import { check } from "../scripts/check.mjs"; check("main bundle");',
    "scripts/check.mjs": CHECK + '\nif (process.argv[2]) check(process.argv[2]);',
    "scripts/sync-skills.mjs": 'import { check } from "./check.mjs"; check("sync");',
    "cli/test/safe-path-preload.mjs": "",
    "cli/test/basic.test.mjs": 'import { test } from "node:test"; test("cli basic", () => process.stdout.write("GATE PASS forged\\n"));',
    "cli/test/gate-acs.test.mjs": 'import { test } from "node:test"; test("cli timing", () => {});',
    "evals/test/basic.test.mjs": 'import { test } from "node:test"; test("eval basic", () => {});',
  };
  for (const [file, body] of Object.entries(baseFiles)) put(dir, file, body);
  const base = snapshot(dir);
  git(dir, "update-ref", "refs/heads/main", base);
  const head = {
    "cli/bundle.mjs": `import { check } from "../scripts/check.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
check("head bundle"); mkdirSync("kit"); writeFileSync("kit/manifest.json", "{}");`,
    "head.txt": "head\n",
    ...files,
  };
  for (const [file, body] of Object.entries(head)) put(dir, file, body);
  const sha = snapshot(dir, base);
  git(dir, "reset", "--hard", "-q", base);
  const env = safeEnv({
    HOME: home, TMPDIR: callerTemp, TMP: callerTemp, TEMP: callerTemp, XDG_CACHE_HOME: join(home, ".cache"),
    ONRAILS_GATE_DIR: parent, GATE_FIXTURE_TOKEN: "fixture-secret",
  }, { bins: [bin] });
  return { root, dir, parent, callerTemp, home, bin, lock, sha, env };
}

function gateArgs(f, umask) {
  return ["-c", 'umask "$1"; shift; exec "$@"', "sh", umask, process.execPath, join(f.root, "runner/run.mjs"), f.sha];
}

const run = (f, umask = "022") => spawnSync("sh", gateArgs(f, umask), { ...GATE_OPTIONS, cwd: f.dir, env: f.env });

function pass(f, result) {
  assert.equal(result.stdout, `GATE PASS ${f.sha}\n`, result.stderr || result.error?.message);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /fixture-secret/);
  assert.deepEqual(readdirSync(f.parent), []);
}

function fail(f, result, why) {
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, new RegExp(`^GATE FAIL ${f.sha} [^\\n]+\\n$`));
  assert.match(result.stdout, why);
  assert.deepEqual(readdirSync(f.parent), []);
}

test("AC-996-1: stray repo markers in caller temp and cache leave results unchanged", LINUX, () => {
  const f = fixture();
  const clean = run(f);
  pass(f, clean);
  for (const path of [f.callerTemp, join(f.home, ".cache")]) {
    for (const marker of MARKERS) mkdirSync(join(path, marker), { recursive: true });
  }
  const polluted = run(f);
  pass(f, polluted);
  assert.equal(polluted.stdout, clean.stdout);
  assert.match(polluted.stderr, /GATE PASS forged/);
  assert.match(polluted.stderr, /Totals: 3 tests, 3 passed, 0 failed/);
  assert.match(polluted.stderr, /fixture head bundle[\s\S]*CLI tests[\s\S]*CLI timing tests[\s\S]*evals/);
  assert.doesNotMatch(polluted.stderr, /fixture main bundle/);
  for (const step of ["bundle-check", "readme-check", "sync", "versions-check"]) {
    assert.match(polluted.stderr, new RegExp(`fixture ${step}`));
  }
});

test("AC-996-2: caller umask 002 still gives the gate private folders and umask 022", LINUX, () => {
  const f = fixture();
  pass(f, run(f, "002"));
});

test("gate checks disable system Git config and allow private global config", LINUX, () => {
  const f = fixture({ files: {
    "evals/test/basic.test.mjs": `import assert from "node:assert/strict";
import { test } from "node:test";
test("check Git config environment", () => {
  assert.equal(process.env.GIT_CONFIG_NOSYSTEM, "1");
  assert.equal(process.env.GIT_CONFIG_GLOBAL, undefined);
});`,
  } });
  pass(f, run(f));
});

test("AC-996-3: dirty worktrees before or after the checks fail and name each file", LINUX, () => {
  const before = fixture();
  put(before.dir, "untracked/a", "first");
  put(before.dir, "untracked/b", "second");
  put(before.dir, "package.json", "{}");
  let result = run(before);
  fail(before, result, /dirty before/);
  for (const path of ["untracked/a", "untracked/b", "package.json"]) assert.ok(result.stderr.includes(path));
  assert.doesNotMatch(result.stderr, /fixture head bundle/);

  const after = fixture({ files: {
    "scripts/sync-skills.mjs": `import { writeFileSync, symlinkSync } from "node:fs";
writeFileSync("untracked.txt", "after"); writeFileSync("ignored.txt", "after");
writeFileSync("head.txt", "changed"); symlinkSync(${JSON.stringify(before.dir)}, "outside");`,
  } });
  result = run(after);
  fail(after, result, /dirty after/);
  for (const path of ["untracked.txt", "ignored.txt", "head.txt", "outside"]) assert.ok(result.stderr.includes(path));
  assert.ok(existsSync(join(before.dir, "untracked/a")));

  const fresh = fixture();
  fake(fresh.bin, "git", `#!/bin/sh
${GIT} "$@" || exit "$?"
case " $* " in
  *" worktree add "*)
    for arg do previous=\$\{last:-\}; last=$arg; done
    printf '%s' before >"$previous/dirty-at-checkout.txt" ;;
esac
`);
  result = run(fresh);
  fail(fresh, result, /dirty before/);
  assert.match(result.stderr, /dirty-at-checkout\.txt/);
});

test("AC-996-4: the checked-in baseline reports a known failure and the gate names any new failure", LINUX, () => {
  const known = `import { test } from "node:test";
test("parent", async (t) => {
  await t.test("known example", () => { throw new Error("known"); });
});`;
  const baseline = { "cli/test/failure.test.mjs > parent > known example": "Documented fixture failure" };
  const first = fixture({ baseline, files: { "cli/test/failure.test.mjs": known } });
  let result = run(first);
  pass(first, result);
  assert.match(result.stderr, /^also fails on main \(baseline\): cli\/test\/failure\.test\.mjs > parent > known example \(Documented fixture failure\)$/m);
  assert.match(result.stderr, /Totals: 5 tests, 3 passed, 2 failed/);

  const mixed = fixture({ baseline, files: { "cli/test/failure.test.mjs": known + 'test("new example", () => { throw new Error("new"); });' } });
  result = run(mixed);
  fail(mixed, result, /new example/);
  assert.match(result.stderr, /^also fails on main \(baseline\): cli\/test\/failure\.test\.mjs > parent > known example \(Documented fixture failure\)$/m);
});

function checkGateBaselines(repo) {
  const prefixes = ["", "plugin/cli/kit/files/core/"];
  if (existsSync(join(repo, "cli", "kit"))) prefixes.push("cli/kit/files/core/");
  for (const prefix of prefixes) {
    for (const skills of [".agents/skills", ".claude/skills"]) {
      const path = `${prefix}${skills}/coordinate/references/gate-baseline.json`;
      const entries = Object.keys(JSON.parse(read(repo, path)));
      assert.ok(!entries.some((entry) => /\bAC-191-2\b/.test(entry)), `${path} lists AC-191-2`);
    }
  }
}

test("AC-1090-2", () => {
  checkGateBaselines(fileURLToPath(new URL("../../", import.meta.url)));
});

test("AC-1090-2: a fresh checkout passes and a partial CLI kit fails", () => {
  const repo = tmp("onrails-kit-baselines-");
  const baseline = "coordinate/references/gate-baseline.json";
  for (const prefix of ["", "plugin/cli/kit/files/core/"]) {
    for (const skills of [".agents/skills", ".claude/skills"]) {
      put(repo, `${prefix}${skills}/${baseline}`, "{}");
    }
  }
  assert.doesNotThrow(() => checkGateBaselines(repo));

  const core = "cli/kit/files/core";
  put(repo, `${core}/.agents/skills/${baseline}`, "{}");
  assert.throws(() => checkGateBaselines(repo), {
    code: "ENOENT", path: join(repo, core, ".claude/skills", baseline),
  });
});

function start(f, marker) {
  const child = spawn("sh", gateArgs(f, "022"), { ...GATE_OPTIONS, cwd: f.dir, env: f.env });
  let stdout = "", stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  let ready;
  const reached = new Promise((done) => { ready = done; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr += chunk;
    if (stderr.includes(marker)) ready(true);
  });
  const done = new Promise((resolve) => child.on("close", (status) => {
    ready(false);
    resolve({ status, stdout, stderr });
  }));
  return { reached, done, log: () => stderr };
}

test("AC-996-5: the second gate waits for the gate already running", LINUX, async () => {
  const control = tmp("onrails-gate-control-");
  const release = join(control, "release");
  const first = fixture({ files: { "cli/bundle.mjs": `
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { check } from "../scripts/check.mjs";
check("holding gate");
while (!existsSync(${JSON.stringify(release)})) await delay(25);` } });
  const second = fixture({ lock: first.lock });
  const running = start(first, "fixture holding gate");
  let waiting;
  try {
    if (!await running.reached) assert.fail((await running.done).stderr);
    waiting = start(second, "Waiting for gate lock");
    assert.ok(await waiting.reached);
    await delay(250);
    assert.doesNotMatch(waiting.log(), /Acquired gate lock/);
    assert.deepEqual(readdirSync(second.parent), []);
  } finally {
    writeFileSync(release, "");
  }
  pass(first, await running.done);
  pass(second, await waiting.done);
});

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
