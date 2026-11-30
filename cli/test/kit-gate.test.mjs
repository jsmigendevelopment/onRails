import assert from "node:assert/strict";
import { test } from "node:test";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { execFileSync, spawn, spawnSync } from "./child.mjs";
import { fake, put, safeEnv, safePath, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/gate.mjs", import.meta.url));
const LINUX = { skip: process.platform !== "linux" && "the kit gate runs on the Linux build machine", timeout: 30_000 };
const GIT = "/usr/bin/git";
const MARKERS = [".git", ".agents", ".codex"];
const CHECK = `
import assert from "node:assert/strict";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const root = join(import.meta.dirname, "..", "..", "..", "..");
const env = process.env;
export function check(step) {
  const temp = env["TMPDIR"];
  assert.ok(temp.startsWith(join(root, "gates") + "/"));
  assert.equal(env.TMP, temp);
  assert.equal(env.TEMP, temp);
  for (const dir of [temp, env.HOME, env.XDG_CACHE_HOME]) {
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    for (const marker of [".git", ".agents", ".codex"]) assert.equal(existsSync(join(dir, marker)), false);
  }
  assert.equal(process.umask(), 0o022);
  assert.equal(env.GATE_FIXTURE_TOKEN, undefined);
  writeFileSync(join(temp, "probe"), "");
  assert.equal(statSync(join(temp, "probe")).mode & 0o777, 0o644);
  mkdirSync(join(root, "observed"), { recursive: true });
  writeFileSync(join(root, "observed", step), temp);
}
`;
// The helpers' safe PATH is used by every spawned Git, npm and node, including the gate.
const git = (dir, ...args) => execFileSync(GIT, args, {
  cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: safeEnv({
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Gate fixture", GIT_AUTHOR_EMAIL: "gate@example.invalid",
    GIT_COMMITTER_NAME: "Gate fixture", GIT_COMMITTER_EMAIL: "gate@example.invalid",
  }),
}).trim();

function snapshot(dir, subject, parent) {
  git(dir, "add", "-A");
  const tree = git(dir, "write-tree");
  return git(dir, "commit-tree", tree, "-m", subject, ...(parent ? ["-p", parent] : []));
}

function fakeCommands(bin, maskEvalExit) {
  const node = "'" + process.execPath.replaceAll("'", "'\\''") + "'";
  fake(bin, "node", `#!/bin/sh
if [ "$1" = --test ] || [ "$1" = --test-concurrency=1 ] || [ "$1" = --test-concurrency=4 ]; then
  exec ${node} --experimental-test-isolation=none "$@"
fi
exec ${node} "$@"
`);
  fakeNpm(bin, maskEvalExit);
}

function fakeNpm(bin, maskEvalExit, version = "10.0.0") {
  fake(bin, "npm", `#!/bin/sh
if [ "$1" = --version ]; then echo '${version}'; exit 0; fi
[ "$1" = run ] || exit 2
case "$2" in
  bundle) exec node bundle.mjs ;;
  bundle:check) exec node check.mjs bundle-check ;;
  readme:check) exec node check.mjs readme-check ;;
  versions:check) exec node check.mjs versions-check ;;
  test:evals)
    export npm_lifecycle_event=test:evals
    export npm_config_user_agent='npm/${version}'
    ${maskEvalExit ? "node --test 'evals/test/*.test.mjs' || true" : "exec node --test 'evals/test/*.test.mjs'"}
    ;;
  *) exit 2 ;;
esac
`);
}

function gateTempParent() {
  const shared = realpathSync("/tmp"), temp = realpathSync(tmpdir());
  return temp === shared || temp.startsWith(shared + sep) ? realpathSync("/var/tmp") : temp;
}

function fixture({ main = {}, head = {}, bins = [], maskEvalExit = false } = {}) {
  const root = tmp("onrails-kit-gate-", gateTempParent());
  const dir = join(root, "source");
  const bin = join(root, "bin");
  mkdirSync(dir);
  fakeCommands(bin, maskEvalExit);
  git(dir, "init", "-q", "-b", "main");
  const files = {
    ".gitignore": "ignored.txt\ncli/kit/\n",
    "cli/bundle.mjs": `import { check } from "../scripts/check.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
check("bundle");
mkdirSync("kit"); writeFileSync("kit/manifest.json", "{}"); writeFileSync("kit/file", "bundled");`,
    "cli/check.mjs": 'import { check } from "../scripts/check.mjs"; if (process.argv[2]) check(process.argv[2]);',
    "scripts/check.mjs": CHECK,
    "scripts/sync-skills.mjs": 'import { check } from "./check.mjs"; check("sync");',
    "cli/test/safe-path-preload.mjs": "",
    "cli/test/basic.test.mjs": 'import { test } from "node:test"; test("cli basic", () => process.stdout.write("GATE PASS forged\\n"));',
    "cli/test/gate-acs.test.mjs": 'import { test } from "node:test"; test("cli timing", () => {});',
    "evals/test/basic.test.mjs": 'import { test } from "node:test"; test("eval basic", () => {});',
    ...main,
  };
  for (const [file, body] of Object.entries(files)) put(dir, file, body);
  const base = snapshot(dir, "main");
  git(dir, "update-ref", "refs/heads/main", base);
  for (const [file, body] of Object.entries({ "head.txt": "head\n", ...head })) put(dir, file, body);
  const sha = snapshot(dir, "head", base);
  git(dir, "reset", "--hard", "-q", base);
  const gate = join(root, "gates");
  const home = join(root, "home");
  const callerTemp = join(root, "caller-temp");
  for (const path of [home, callerTemp]) mkdirSync(path);
  const env = safeEnv({
    HOME: home, TMPDIR: callerTemp, TMP: callerTemp, TEMP: callerTemp, XDG_CACHE_HOME: join(home, ".cache"),
    ONRAILS_GATE_DIR: gate, ONRAILS_GATE_LOCK: join(gate, "lock"), GATE_FIXTURE_TOKEN: "fixture-secret",
  }, { bins: [...bins, bin] });
  return { root, dir, sha, base, gate, home, callerTemp, env };
}

function run(f, umask = "022") {
  const out = join(f.root, "gate.out"), err = join(f.root, "gate.err");
  const outFd = openSync(out, "w"), errFd = openSync(err, "w");
  try {
    const result = spawnSync("sh", ["-c", 'umask "$1"; shift; exec "$@"', "sh", umask, process.execPath, SCRIPT, f.sha, "-", f.base],
      { cwd: f.dir, env: f.env, stdio: ["ignore", outFd, errFd], timeout: 25_000 });
    return { ...result, stdout: readFileSync(out, "utf8"), stderr: readFileSync(err, "utf8") };
  } finally {
    closeSync(outFd);
    closeSync(errFd);
  }
}

function pass(f, result) {
  assert.equal(result.stdout, `GATE PASS ${f.sha}\n`, result.stderr);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /fixture-secret/);
}

test("AC-996-1: stray repo markers in the caller's temp and cache leave gate results unchanged", LINUX, () => {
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
  assert.match(polluted.stderr, /Head totals: 3 tests, 3 passed, 0 failed/);
  assert.deepEqual(readdirSync(join(f.root, "observed")).sort(), ["bundle", "bundle-check", "readme-check", "sync", "versions-check"]);
  const temps = readdirSync(join(f.root, "observed")).map((name) => readFileSync(join(f.root, "observed", name), "utf8"));
  assert.equal(new Set(temps).size, temps.length);
  assert.ok(temps.every((dir) => !existsSync(dir)));
});

test("AC-996-2: caller umask 002 still gives each gate step a private temp folder", LINUX, () => {
  const f = fixture();
  pass(f, run(f, "002"));
  assert.equal(statSync(join(f.gate, "lock")).mode & 0o022, 0);
});

test("AC-996-1: fixtures follow a private TMPDIR independent of the checkout", LINUX, (t) => {
  const parent = tmp("onrails-gate-location-", gateTempParent());
  const previous = process.env.TMPDIR;
  t.after(() => { if (previous === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previous; });
  process.env.TMPDIR = parent;
  const f = fixture();
  assert.equal(dirname(f.root), parent);
  assert.equal(statSync(f.root).mode & 0o777, 0o700);
  pass(f, run(f));
});

test("AC-996-3: dirty worktrees before or after the checks fail and name each file", LINUX, () => {
  const bin = tmp("onrails-gate-git-");
  fake(bin, "git", `#!/bin/sh
${GIT} "$@" || exit "$?"
case " $* " in
  *" worktree add "*) for arg do previous=${"$"}{last:-}; last=$arg; done
    printf '%s' before >"$previous/ignored.txt"
    printf '%s' before >"$previous/untracked.txt"
    ;;
esac
`);
  for (const before of [true, false]) {
    const f = fixture(before ? { bins: [bin] } : { head: {
      "scripts/sync-skills.mjs": `import { writeFileSync } from "node:fs";
writeFileSync("ignored.txt", "after"); writeFileSync("untracked.txt", "after"); writeFileSync("head.txt", "changed");`,
    } });
    const result = run(f);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, new RegExp(`^GATE FAIL ${f.sha} [^\\n]+\\n$`));
    assert.match(result.stderr, /!! ignored\.txt/);
    assert.match(result.stderr, /\?\? untracked\.txt/);
    assert.match(result.stderr, before ? /before/ : / M head\.txt/);
    assert.deepEqual(readdirSync(f.gate), ["lock"]);
    assert.equal(git(f.dir, "worktree", "list", "--porcelain").match(/^worktree /gm).length, 1);
  }
  const f = fixture({ head: { "scripts/sync-skills.mjs":
    'import { writeFileSync } from "node:fs"; writeFileSync("cli/kit/stray.txt", "after");' } });
  const result = run(f);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /worktree is dirty after checks/);
  assert.match(result.stderr, /generated file changed: cli\/kit\/stray\.txt/);
});

test("AC-996-3: generated filenames with distinct bytes are reported separately", LINUX, () => {
  const f = fixture({
    main: { "cli/bundle.mjs": `import { mkdirSync, writeFileSync } from "node:fs";
mkdirSync("kit"); writeFileSync("kit/manifest.json", "{}"); writeFileSync("kit/�", "same");` },
    head: { "evals/test/basic.test.mjs": `import { test } from "node:test";
import { writeFileSync } from "node:fs";
test("add a byte filename", () => {
  writeFileSync(Buffer.concat([Buffer.from("cli/kit/"), Buffer.from([255])]), "same");
});` },
  });
  const result = run(f);
  assert.equal(result.stdout, `GATE FAIL ${f.sha} worktree is dirty after checks\n`, result.stderr);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /generated file changed: cli\/kit\/\\xff/i);
});

test("AC-996-3: a symlink in the generated output path leaves the outside kit intact", LINUX, () => {
  const f = fixture({ head: { "evals/test/basic.test.mjs": `import { test } from "node:test";
import { rmSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";
test("replace the CLI directory", () => {
  rmSync("cli", { recursive: true });
  symlinkSync(resolve("../../..", "outside"), "cli", "dir");
});` } });
  put(f.root, "outside/kit/manifest.json", "{}");
  put(f.root, "outside/kit/keep.txt", "outside worktree");
  const result = run(f);
  assert.equal(readFileSync(join(f.root, "outside/kit/keep.txt"), "utf8"), "outside worktree");
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /worktree is dirty after checks/);
  assert.match(result.stderr, /\?\? cli/);
  assert.deepEqual(readdirSync(f.gate), ["lock"]);
});

const failures = (more = "") => `import { test } from "node:test";
test("shared failure", () => { throw new Error("shared"); });
${more}`;

test("AC-996-3: Git cleanup leaves the file outside its run intact", LINUX, () => {
  const f = fixture({ head: { "scripts/sync-skills.mjs": `
import assert from "node:assert/strict";
import { existsSync, symlinkSync } from "node:fs";
import { join } from "node:path";
const capture = join(import.meta.dirname, "../../git/tmp/git-output");
assert.ok(!existsSync(capture), "Git must capture through a pipe");
symlinkSync(join(import.meta.dirname, "../../../../keep.txt"), capture);
` } });
  put(f.root, "keep.txt", "outside gate run");
  const result = run(f);
  assert.equal(readFileSync(join(f.root, "keep.txt"), "utf8"), "outside gate run");
  pass(f, result);
});

test("AC-996-4: failing files run on main and only matching failures also fail on main", LINUX, () => {
  const f = fixture({
    main: { "cli/test/basic.test.mjs": failures(), "evals/test/basic.test.mjs": failures() },
    head: {
      "cli/test/basic.test.mjs": failures('test("head failure", () => { throw new Error("head only"); });'),
      "evals/test/added.test.mjs": failures(),
    },
  });
  for (const cached of [false, true]) {
    const result = run(f);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, new RegExp(`^GATE FAIL ${f.sha} [^\\n]+\\n$`));
    assert.match(result.stderr, /cli\/test\/basic\.test\.mjs.*shared failure.*also fails on main/);
    assert.match(result.stderr, /cli\/test\/basic\.test\.mjs.*head failure.*new/);
    assert.doesNotMatch(result.stderr, /head failure.*also fails on main/);
    assert.match(result.stderr, /evals\/test\/basic\.test\.mjs.*shared failure.*also fails on main/);
    assert.match(result.stderr, /evals\/test\/added\.test\.mjs.*shared failure.*new/);
    assert.match(result.stderr, /Head totals: 5 tests, 1 passed, 4 failed/);
    assert.match(result.stdout, /new failures.*cli\/test\/basic\.test\.mjs.*head failure.*evals\/test\/added\.test\.mjs.*shared failure/);
    assert.match(result.stderr, /Main comparison totals: 3 tests, 1 passed, 2 failed/);
    assert.equal(/main.*npm run bundle/.test(result.stderr), !cached, result.stderr);
  }
});

test("AC-996-4: the verdict names shared-only failures", LINUX, () => {
  const shared = fixture({ main: { "cli/test/basic.test.mjs": failures() } });
  const sharedResult = run(shared);
  assert.equal(sharedResult.stdout, `GATE FAIL ${shared.sha} only failures shared with main\n`, sharedResult.stderr);
  assert.equal(sharedResult.status, 1);
});

test("AC-996-4: the verdict names an incomplete comparison", LINUX, () => {
  const incomplete = fixture({
    main: { "evals/test/basic.test.mjs": "process.exit(19);" },
    head: { "evals/test/basic.test.mjs": failures() },
  });
  const incompleteResult = run(incomplete);
  assert.match(incompleteResult.stdout, new RegExp(`^GATE FAIL ${incomplete.sha} comparison incomplete[^\\n]*\\n$`), incompleteResult.stderr);
  assert.equal(incompleteResult.status, 1);
});

test("AC-996-4: main runs the same suites and npm lifecycle as head and caches the whole run", LINUX, () => {
  const f = fixture({ main: { "evals/test/basic.test.mjs": `import { test } from "node:test";
test("npm lifecycle failure", () => {
  if (process.env.npm_lifecycle_event === "test:evals") throw new Error("npm lifecycle");
});` } });
  const first = run(f);
  assert.match(first.stderr, /evals\/test\/basic\.test\.mjs.*npm lifecycle failure.*also fails on main/);
  assert.match(first.stderr, /^\[main\] npm run test:evals$/m);
  assert.deepEqual(first.stderr.match(/^\[main\] node --test.*$/gm)?.map((line) => line.replace("[main]", "[head]")),
    first.stderr.match(/^\[head\] node --test.*$/gm));
  assert.match(first.stderr, /Main comparison totals: 3 tests, 2 passed, 1 failed/);
  assert.equal(first.status, 1);
  const cached = run(f);
  assert.equal(cached.stdout, first.stdout);
  assert.doesNotMatch(cached.stderr, /^\[main\]/m);
  assert.match(cached.stderr, /Main comparison totals: 3 tests, 2 passed, 1 failed/);
});

test("AC-996-4: a green head still compares and caches all main checks", LINUX, () => {
  const f = fixture({
    main: { "cli/check.mjs": 'if (process.argv[2] === "versions-check") process.exitCode = 1;' },
    head: { "cli/check.mjs": 'import { check } from "../scripts/check.mjs"; check(process.argv[2]);' },
  });
  const first = run(f);
  for (const label of ["head", "main"]) {
    for (const check of ["bundle", "bundle:check", "versions:check", "readme:check", "test:evals"]) {
      assert.ok(first.stderr.includes(`[${label}] npm run ${check}\n`), first.stderr);
    }
    assert.ok(first.stderr.includes(`[${label}] node scripts/sync-skills.mjs --check\n`), first.stderr);
    assert.equal(first.stderr.match(new RegExp(`^\\[${label}\\] node --test`, "gm"))?.length, 2);
  }
  assert.match(first.stderr, /versions:check: fails on main only/);
  assert.match(first.stderr, /Main comparison totals: 3 tests, 3 passed, 0 failed/);
  pass(f, first);
  const cached = run(f);
  pass(f, cached);
  assert.doesNotMatch(cached.stderr, /^\[main\]/m);
  assert.match(cached.stderr, /versions:check: fails on main only/);
  assert.match(cached.stderr, /Main comparison totals: 3 tests, 3 passed, 0 failed/);
  const shared = run({ ...f, sha: f.base });
  assert.equal(shared.status, 1);
  assert.match(shared.stdout, /failed: versions:check/);
  assert.match(shared.stderr, /versions:check: also fails on main/);
});

test("AC-996-4: a different npm path or version invalidates the main cache", LINUX, () => {
  const evalFile = "evals/test/basic.test.mjs";
  const evalTest = (fails) => `import { test } from "node:test";
test("runner-dependent failure", () => { if (${fails}) throw new Error("eval failed"); });`;
  const f = fixture({
    main: { [evalFile]: evalTest('process.env.npm_config_user_agent === "npm/10.0.0"') },
    head: { [evalFile]: evalTest("true") },
  });
  const bin = join(f.root, "alternate-npm");
  const changed = { ...f, env: { ...f.env, PATH: safePath(bin, join(f.root, "bin")) } };
  const first = run(f);
  assert.match(first.stdout, /only failures shared with main/);
  for (const [version, verdict] of [
    ["10.0.0", /only failures shared with main/],
    ["11.0.0", /new failures.*runner-dependent failure/],
  ]) {
    fakeNpm(bin, false, version);
    const result = run(changed);
    assert.match(result.stdout, verdict);
    assert.match(result.stderr, /^\[main\] npm run test:evals$/m);
  }
});

test("AC-996-4: suite paths and duplicate counts distinguish failures", LINUX, () => {
  const nested = (suite, duplicates) => `import { describe, it } from "node:test";
describe("${suite}", () => {
  it("rejects bad input", () => { throw new Error("different suites"); });
});
for (let i = 0; i < ${duplicates}; i++) {
  it("duplicate failure", () => { throw new Error("duplicate"); });
}`;
  const f = fixture({
    main: { "cli/test/basic.test.mjs": nested("read", 1) },
    head: { "cli/test/basic.test.mjs": nested("write", 2) },
  });
  const result = run(f);
  assert.match(result.stderr, /cli\/test\/basic\.test\.mjs.*write > rejects bad input.*new/);
  assert.doesNotMatch(result.stderr, /rejects bad input.*also fails on main/);
  assert.equal(result.stderr.match(/duplicate failure: also fails on main/g)?.length, 1);
  assert.equal(result.stderr.match(/duplicate failure: new/g)?.length, 1);
  assert.equal(result.status, 1);
});

test("AC-996-4: a zero-exit eval with a new failure or cancellation fails the gate", LINUX, () => {
  for (const [body, summary] of [
    ['() => { throw new Error("failure"); }', /1 failed, 0 cancelled/],
    ['() => new Promise(() => {})', /0 failed, 1 cancelled/],
  ]) {
    const f = fixture({ maskEvalExit: true, head: { "evals/test/basic.test.mjs": `import { test } from "node:test";
test("masked eval", ${body});` } });
    const result = run(f);
    assert.match(result.stderr, new RegExp(`Head totals: .* ${summary.source}`));
    assert.doesNotMatch(result.stderr, /^\[head\] step failed/m);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /new failures.*evals\/test\/basic\.test\.mjs.*masked eval/);
  }
});

test("AC-996-4: swapping which same-named sibling fails is a new failure", LINUX, () => {
  const siblings = (first, second) => `import { describe, it } from "node:test";
import assert from "node:assert/strict";
describe("input", () => {
  it("rejects bad input", () => assert.equal(${first}, true));
  it("rejects bad input", () => assert.equal(${second}, true));
});`;
  const f = fixture({
    main: { "cli/test/basic.test.mjs": siblings(false, true) },
    head: { "cli/test/basic.test.mjs": siblings(true, false) },
  });
  const result = run(f);
  assert.match(result.stdout, /new failures.*input > rejects bad input/);
  assert.doesNotMatch(result.stderr, /rejects bad input: also fails on main/);
  assert.equal(result.status, 1);
});

function start(f, name) {
  const out = join(f.root, name + ".out"), err = join(f.root, name + ".err");
  const outFd = openSync(out, "w"), errFd = openSync(err, "w");
  let child;
  try {
    child = spawn(process.execPath, [SCRIPT, f.sha, "996", f.base], {
      cwd: f.dir, env: f.env, stdio: ["ignore", outFd, errFd],
    });
  } finally {
    closeSync(outFd);
    closeSync(errFd);
  }
  const stderr = () => readFileSync(err, "utf8");
  const done = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (status) => resolve({ stdout: readFileSync(out, "utf8"), stderr: stderr(), status }));
  });
  return { child, stderr, done };
}

async function until(predicate) {
  for (let i = 0; i < 240; i++) {
    if (predicate()) return;
    await delay(25);
  }
  assert.fail("the gate did not reach the expected step");
}

const HOLD_BUNDLE = `import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
const root = join(import.meta.dirname, "..", "..", "..", "..");
writeFileSync(join(root, "entered-" + process.pid), "");
for (let i = 0; i < 400 && !existsSync(join(root, "release")); i++) await delay(25);
if (!existsSync(join(root, "release"))) throw Error("fixture timed out");`;

test("AC-996-5: a second gate waits for the first gate's lock", LINUX, async (t) => {
  const f = fixture({ head: { "cli/bundle.mjs": HOLD_BUNDLE } });
  const entered = () => readdirSync(f.root).filter((name) => name.startsWith("entered-")).length;
  t.after(() => put(f.root, "release", ""));
  const first = start(f, "first");
  t.after(() => first.child.kill("SIGTERM"));
  await until(() => entered() === 1);
  const second = start(f, "second");
  t.after(() => second.child.kill("SIGTERM"));
  await until(() => /waiting for gate lock/.test(second.stderr()));
  await delay(200);
  assert.equal(entered(), 1);
  assert.doesNotMatch(second.stderr(), /acquired gate lock/);
  put(f.root, "release", "");
  pass(f, await first.done);
  pass(f, await second.done);
  assert.equal(entered(), 2);
});

test("INT, TERM and HUP remove the worktree and private folders before the failure verdict", LINUX, async (t) => {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    const f = fixture({ head: { "cli/bundle.mjs": HOLD_BUNDLE } });
    const gate = start(f, signal);
    t.after(() => gate.child.kill("SIGTERM"));
    await until(() => readdirSync(f.root).some((name) => name.startsWith("entered-")));
    assert.ok(gate.child.kill(signal));
    const result = await gate.done;
    assert.equal(result.stdout, `GATE FAIL ${f.sha} interrupted by ${signal}\n`, result.stderr);
    assert.equal(result.status, 1);
    assert.deepEqual(readdirSync(f.gate), ["lock"]);
    assert.equal(git(f.dir, "worktree", "list", "--porcelain").match(/^worktree /gm).length, 1);
  }
});
