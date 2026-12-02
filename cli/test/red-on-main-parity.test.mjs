import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { inherits } from "./safe-path-scan.mjs";
import { tmp, unixOnly } from "./helpers.mjs";
import { calls, fixture, git, goRow, goRows, JS, JS_ROW, NODE_TEST, pair } from "./red-on-main-helpers.mjs";

test("J1: parity runs when the checkout has no access to the pinned main commit", () => {
  const f = fixture({ head: JS });
  const previous = process.env.GIT_DIR;
  process.env.GIT_DIR = join(f.dir, ".git");
  try {
    const { base, head } = pair(f);
    assert.ok(base.stdout.includes(JS_ROW), base.stdout);
    assert.deepEqual(head.stdoutBytes, base.stdoutBytes);
  } finally {
    if (previous === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = previous;
  }
});

test("AC-1214-1: reads a Go blob when cat-file rejects NUL-delimited batch input", () => {
  const file = "sample_test.go";
  const f = fixture({ head: { [file]: "package sample\n// AC-1214-7\n" } });
  const { head } = pair(f, { config: { legacyCatFile: true } });
  assert.deepEqual(goRows(head), [goRow("AC-1214-7", file)]);
  assert.ok(calls(head.log).every(({ args }) => !(args.includes("cat-file") && args.includes("-z"))));
});

test("J1: JS-only banners, TAP results, exit codes and notes match main", () => {
  const red = { "test/red.test.mjs": NODE_TEST + 'test("AC-9-2: red", async (t) => { await t.test("nested", () => assert.equal(1, 2)); });\n' };
  const missing = { "test/wrong.test.mjs": NODE_TEST + 'test("AC-9-3: missing", async () => { await import("./absent.mjs"); });\n' };
  const pack = { "spec/pack.test.mjs": 'import { it } from "vitest";\nit("AC-9-4: uses Vitest", () => {});' };
  for (const [files, status, expected] of [
    [{}, 0, /adds no AC test/],
    [JS, 0, /AC-9-1 \| green on base/],
    [red, 0, /AC-9-2 \| red \(assertion\)/],
    [missing, 1, /AC-9-3 \| cannot-run/],
    [pack, 0, /AC-9-4 \| not run \(vitest/],
  ]) {
    const { head, base } = pair(fixture({ head: files }));
    assert.equal(head.status, status, head.stderr);
    assert.match(head.stdout, expected);
    assert.deepEqual(head.stdoutBytes, base.stdoutBytes);
    assert.deepEqual(goRows(head), []);
  }
});

test("J3: annotated tags and default origin/main use the real repo from a linked checkout", () => {
  const f = fixture({
    base: { "src/value": "merge base", "run/in/subfolder/keep": "", "x_test.go": "old" },
    later: { "src/value": "base tip", "x_test.go": "AC-1214-90" },
    head: {
      "x_test.go": "AC-1214-91",
      "test/check.test.mjs": NODE_TEST + `
import { readFileSync } from "node:fs";
test("AC-9-1: base tip", () => assert.equal(readFileSync("src/value", "utf8"), "base tip"));
`,
    },
  });
  git(f.dir, ["tag", "-am", "head tag", "head-tag", f.sha]);
  git(f.dir, ["tag", "-am", "base tag", "base-tag"]);
  git(f.dir, ["update-ref", "refs/remotes/origin/main", "main"]);
  const linked = join(tmp("onrails linked-"), "linked");
  git(f.dir, ["worktree", "add", "--detach", linked, "main"]);
  const originalTrees = git(f.dir, ["worktree", "list", "--porcelain"]);
  const decoy = fixture();
  const originalIndex = readFileSync(join(decoy.dir, ".git", "index"));
  const options = { cwd: join(linked, "run", "in", "subfolder"), config: {},
    extra: { GIT_DIR: join(decoy.dir, ".git"), GIT_INDEX_FILE: join(decoy.dir, ".git", "index"), GIT_WORK_TREE: decoy.dir } };
  for (const refs of [["--head", "head-tag", "--base", "base-tag"], ["--head", "head-tag"]]) {
    const { head } = pair(f, { ...options, refs });
    assert.equal(head.status, 0, head.stderr);
    assert.ok(head.stdout.includes(JS_ROW), head.stdout);
    assert.deepEqual(goRows(head), [goRow("AC-1214-91", "x_test.go")]);
    const list = calls(head.log).find(({ args }) => args.includes("--raw")).args;
    assert.deepEqual(list.slice(-4, -2), [git(f.dir, ["merge-base", "main", f.sha]), f.sha]);
  }
  const { head } = pair(f, { ...options, refs: ["--head", "missing-tag"] });
  assert.equal(head.status, 2);
  assert.match(head.stderr, /^red-on-main: git rev-parse:/);
  assert.deepEqual(goRows(head), []);
  assert.equal(git(f.dir, ["worktree", "list", "--porcelain"]), originalTrees);
  assert.deepEqual(readFileSync(join(decoy.dir, ".git", "index")), originalIndex);
  git(f.dir, ["worktree", "remove", linked]);
});

test("J4: checkout hook, fsmonitor and external diff stay idle with Git configuration enabled", unixOnly, () => {
  for (const headFiles of [JS, { ...JS, "x_test.go": "AC-1214-92" }]) {
    const f = fixture({ base: { ".gitattributes": "*.mjs diff=sentinel\n*_test.go diff=sentinel\n" }, head: headFiles });
    const sideEffects = join(f.dir, "side-effects");
    const trap = join(f.dir, "trap");
    const hook = join(f.dir, ".git", "hooks", "post-checkout");
    const body = '#!/bin/sh\nprintf "called\\n" >> "$ONRAILS_SIDE_EFFECTS"\n';
    for (const file of [trap, hook]) {
      writeFileSync(file, body);
      chmodSync(file, 0o755);
    }
    git(f.dir, ["config", "core.fsmonitor", "./trap"]);
    git(f.dir, ["config", "diff.sentinel.command", "./trap"]);
    git(f.dir, ["config", "diff.renames", "true"]);
    const { head } = pair(f, { config: {}, extra: { ONRAILS_SIDE_EFFECTS: sideEffects } });
    assert.ok(head.stdout.includes(JS_ROW));
    assert.equal(existsSync(sideEffects), false);
    const list = calls(head.log).find(({ args }) => args.includes("--raw"));
    if ("x_test.go" in headFiles) {
      assert.deepEqual(list.args.slice(0, 4), ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"]);
      assert.ok(list.args.includes("--no-renames") && list.args.includes("--no-ext-diff"));
      assert.deepEqual(list.args.slice(-2), ["--", "*_test.go"]);
    } else {
      assert.equal(list, undefined);
    }
  }
});

test("J2/P1: Node bundles before copying, from spaced Unicode paths and without package-manager shims", () => {
  const bins = tmp("onrails fake bin-");
  const prefix = tmp("onrails npm prefix-");
  const corepack = tmp("onrails corepack cache-");
  const files = tmp("onrails shim log-");
  const mark = join(files, "call");
  const win = process.platform === "win32";
  for (const tool of ["npm", "npx", "pnpm", "yarn", "corepack", "go"]) {
    const file = join(bins, tool + (win ? ".cmd" : ""));
    writeFileSync(file, win ? '@echo unexpected>>"%ONRAILS_SHIM_LOG%"\r\n@exit /b 99\r\n' :
      '#!/bin/sh\nprintf "unexpected\\n" >> "$ONRAILS_SHIM_LOG"\nexit 99\n');
    if (!win) chmodSync(file, 0o755);
  }
  const f = fixture({
    base: {
      "nested space π/package.json": '{"type":"module"}',
      "cli/scripts/bundle.mjs": `import { existsSync, writeFileSync } from "node:fs";
if (existsSync("nested space π/test/check.test.mjs")) throw new Error("test already copied");
writeFileSync("nested space π/bundled", "bundled before copy");`,
    },
    head: {
      "nested space π/test/check.test.mjs": NODE_TEST + `import { readFileSync } from "node:fs";
test("AC-9-1: nearest package", () => assert.equal(readFileSync("bundled", "utf8"), "bundled before copy"));`,
      "nested space π/x_test.go": "AC-1214-93",
    },
  });
  const { head, base } = pair(f, { bins: [bins], config: {},
    extra: { ONRAILS_SHIM_LOG: mark, npm_config_prefix: prefix, COREPACK_HOME: corepack } });
  assert.match(head.stdout, /AC-9-1 \| green on base/);
  assert.match(head.stdout, /was bundled first/);
  assert.deepEqual(goRows(head), [goRow("AC-1214-93", "nested space π/x_test.go")]);
  for (const result of [head, base]) {
    const processes = calls(result.log).filter(({ command }) => command !== "git");
    assert.equal(processes.length, 2);
    assert.match(processes[0].args[0], /cli[\\/]scripts[\\/]bundle\.mjs$/);
    assert.deepEqual(processes[1].args.slice(0, 2), ["--test", "--test-reporter=tap"]);
    assert.equal(basename(processes[1].cwd), "nested space π");
  }
  for (const dir of [files, prefix, corepack]) assert.deepEqual(readdirSync(dir), []);
});

test("E1: JS and Go launchers preserve main's environment filters", () => {
  const home = tmp("onrails caller home-");
  writeFileSync(join(home, "sentinel"), "untouched");
  const dummyKeys = ["DUMMY_TOKEN", "DUMMY_SECRET", "DUMMY_PASSWORD", "DUMMY_API_KEY", "GIT_EXTRA", "GH_EXTRA", "GITHUB_EXTRA"];
  const f = fixture({ head: { "x_test.go": "AC-1214-94", "test/check.test.mjs": NODE_TEST + `
import { dirname, join } from "node:path";
test("AC-9-1: temp home", () => {
  for (const key of ${JSON.stringify(dummyKeys)}) assert.equal(process.env[key], undefined, key);
  assert.equal(process.env.npm_config_ignore_scripts, "true");
  assert.equal(process.env.HOME, process.env.USERPROFILE);
  assert.equal(dirname(dirname(process.env.HOME)), process.env.ONRAILS_PROBE_ROOT);
  assert.equal(process.env.XDG_CONFIG_HOME, join(process.env.HOME, ".config"));
  assert.equal(process.env.XDG_CACHE_HOME, join(process.env.HOME, ".cache"));
  assert.equal(process.env.XDG_DATA_HOME, join(process.env.HOME, ".local"));
});` } });
  const scratch = tmp("onrails environment-");
  const extra = { ...Object.fromEntries(dummyKeys.map((key) => [key, "fixture"])),
    NODE_TEST_CONTEXT: "parent", FORCE_COLOR: "0", NO_COLOR: "1", HOME: home, ONRAILS_PROBE_ROOT: scratch };
  const { head, base } = pair(f, { config: {}, scratch, extra });
  assert.ok(head.stdout.includes(JS_ROW), head.stdout);
  for (const result of [base, head]) {
    for (const { keys, command } of calls(result.log)) {
      for (const key of dummyKeys) assert.ok(!keys.includes(key), key);
      if (command !== "git") for (const key of ["NODE_TEST_CONTEXT", "FORCE_COLOR", "NO_COLOR"]) assert.ok(!keys.includes(key), key);
    }
  }
  assert.deepEqual(readdirSync(home), ["sentinel"]);
  assert.equal(readFileSync(join(home, "sentinel"), "utf8"), "untouched");
});

test("E2: invalid, in-repo and undersized temp roots preserve main's exit 2", () => {
  const f = fixture({ head: JS });
  const inner = join(f.dir, "inside");
  mkdirSync(inner);
  const gone = join(tmp("onrails missing-"), "missing");
  for (const [options, expected] of [
    [{ extra: { TMPDIR: gone, TMP: gone, TEMP: gone } }, /not a folder that exists/],
    [{ scratch: inner }, /inside the repository/],
    [{ args: ["--min-free-gb", "100000000"] }, /Nothing was copied/],
  ]) {
    const { head } = pair(f, options);
    assert.equal(head.status, 2);
    assert.match(head.stderr, expected);
  }
  assert.equal(git(f.dir, ["worktree", "list", "--porcelain"]).split("worktree ").length, 2);
});

test("G7: the safe-PATH scanner covers the new process fixtures", () => {
  for (const name of ["red-on-main-preload.mjs", "fixtures/red-on-main-transport.mjs"]) {
    const contents = readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
    assert.deepEqual(inherits(contents), [], name);
  }
});
