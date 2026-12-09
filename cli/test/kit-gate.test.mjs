import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { spawn } from "./child.mjs";
import { fake, put, read, tmp } from "./helpers.mjs";
import { GATE_OPTIONS, GIT, LINUX, MARKERS, fail, fixture, gateArgs, pass, run } from "./kit-gate-fixture.mjs";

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

// #1605: the evals suite's runner writes its TAP to a file. The test it runs reads the runner's command line and
// prints the file's path; the gate must have put it in a folder inside its run folder, under the gate parent.
test("AC-1605-1: the gate writes the evals TAP file inside its run folder and nothing under the caller's temp", LINUX, () => {
  const f = fixture({ files: {
    "evals/test/basic.test.mjs": `import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
test("TAP destination", () => {
  const args = readFileSync("/proc/" + process.ppid + "/cmdline", "utf8").split("\\0");
  const taps = args.filter((arg) => arg.startsWith("--test-reporter-destination=") && arg.endsWith(".tap"));
  assert.equal(taps.length, 1, args.join(" "));
  const tap = taps[0].slice("--test-reporter-destination=".length);
  assert.ok(existsSync(tap), tap);
  process.stdout.write("TAP destination: " + tap + "\\n");
});`,
  } });
  const result = run(f);
  pass(f, result);
  const tap = result.stderr.match(/^# TAP destination: (.+)$/m)?.[1];
  assert.ok(tap, result.stderr);
  const [run_, tapFolder] = [dirname(dirname(tap)), dirname(tap)];
  assert.equal(dirname(run_), f.parent, `the TAP file ${tap} is in the gate's run folder under ${f.parent}`);
  assert.match(basename(run_), /^onrails-gate-/);
  assert.match(basename(tapFolder), /^onrails-gate-tap-/);
  assert.deepEqual(readdirSync(f.callerTemp), [], "nothing under the caller's temp");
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
