// #1677: each Go AC row gets the reason no Go run could prove it, or "not run yet". pair() compares head with main's
// evaluator on the same commits; no `go` and no package manager runs.
import assert from "node:assert/strict";
import { chmodSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { findGoTests, reportGoTests } from "../../.agents/skills/pr-review/scripts/red-on-main-go.mjs";
import { scan } from "../../.agents/skills/pr-review/scripts/red-on-main-go-shape.mjs";
import { fixture, git, goRow, goRows, JS, JS_ROW, pair, REASON } from "./red-on-main-go-helpers.mjs";

const SCRIPTS = fileURLToPath(new URL("../../.agents/skills/pr-review/scripts/", import.meta.url));
const [VALUE, NAME, TWICE, FLOW, HARNESS, , LEFT_OUT, TOP] = [
  "t.Run used as a value in this test function", "AC name not a plain literal", "AC name not unique under its parent",
  "t.Run in a loop, a closure, a helper or a function with a label or goto", "a test file in this folder sets up TestMain or testing.Main",
  "", "Go may leave this file out (a build line or an OS or architecture name)", "the same Test name is in two test files of this folder",
];
const go = (...funcs) => `package p\n\nimport "testing"\n\n${funcs.join("\n")}`;
const fn = (name, body) => `func ${name}(t *testing.T) {\n${body}\n}\n`;
const rows = (head, base) => pair(fixture({ base, head })).rows;

test("AC-1677-1: WHEN Run is assigned, copied, passed or returned, in one step or two THEN every AC in that function is cannot-run with the value reason, a literal sibling too", () => {
  const file = go(fn("TestA", 'f := t.Run\nf("AC-1677-11", nil)\nt.Run("AC-1677-12", nil)'), fn("TestB", 'u := t\nu.Run("AC-1677-13", nil)'),
    fn("TestC", 'helper(t.Run)\nt.Run("AC-1677-14", nil)'), fn("TestD", 'get := func() any { return t.Run }\nt.Run("AC-1677-15", nil)\n_ = get'),
    fn("TestE", 't.Run("AC-1677-16", nil)'));
  assert.deepEqual(rows({ "a_test.go": file }), [goRow("AC-1677-11, AC-1677-12, AC-1677-13, AC-1677-14, AC-1677-15", "a_test.go", VALUE), goRow("AC-1677-16", "a_test.go")]);
});

test("AC-1677-1: WHEN t.Run's t is not the test's *testing.T (declared again, a package-level t, an outer t in a callback) THEN every AC in that function is cannot-run with the value reason", () => {
  const head = { "a/a_test.go": go(fn("TestA", 't := fake()\nt.Run("AC-1-4", f)')), "b/b_test.go": go("var t = fake{}\n", 'func TestA(x *testing.T) { t.Run("AC-1-1", f) }\n'),
    "c/c_test.go": go(fn("TestA", 't.Run("AC-1-8", f)\nt.Run("AC-1-7", func(u *testing.T) { t.Run("AC-1-8", g) })')) };
  assert.deepEqual(rows(head), [goRow("AC-1-4", "a/a_test.go", VALUE), goRow("AC-1-1", "b/b_test.go", VALUE), goRow("AC-1-8, AC-1-7", "c/c_test.go", VALUE)]);
});

test("AC-1677-2: WHEN an AC ID reaches t.Run through a helper with a computed name THEN its row is cannot-run with the name reason, as on main", () => {
  const file = go('func TestA(t *testing.T) { run(t, "AC-1-1", f) }\n', "func run(t *testing.T, name string, f func(*testing.T)) { t.Run(name, f) }\n");
  assert.deepEqual(rows({ "a_test.go": file }), [goRow("AC-1-1", "a_test.go", NAME)]);
});

test("AC-1677-3: WHEN two names under one parent are the same in Go's spelling (an escaped rune, or a / path) THEN both are cannot-run with the name reason", () => {
  const head = { "a/a_test.go": go(fn("TestA", 't.Run("AC-1-2 x\u200B", f)\nt.Run(`AC-1-2 x\\u200b`, f)')),
    "b/b_test.go": go(fn("TestA", 't.Run("AC-1-3/x", f)\nt.Run("AC-1-3", func(t *testing.T) { t.Run("x", g) })')) };
  assert.deepEqual(rows(head), [goRow("AC-1-2", "a/a_test.go", TWICE), goRow("AC-1-3", "b/b_test.go", TWICE)]);
  const soft = Buffer.from(go(fn("TestA", 't.Run("AC-1-2 x\u00AD", f)\nt.Run(`AC-1-2 x\\u00ad`, f)')), "utf8").toString("latin1");
  assert.deepEqual(scan(soft, "a_test.go", { harness: false, unread: false, tops: new Map() }), [{ ids: "AC-1-2", reason: TWICE }]);
});

test("AC-1677-2: WHEN a t.Run name is computed, joined, or repeated under one parent THEN its row is cannot-run with the name reason", () => {
  const nested = (name) => `t.Run("${name}", func(t *testing.T) { t.Run("AC-1677-25", nil) })`;
  const file = go(fn("TestA", 'name := "AC-1677-21"\nt.Run(name, nil)'), fn("TestB", 't.Run("AC-1677-22 " + s, nil)'),
    fn("TestC", 't.Run("AC-1677-23", nil)\nt.Run("AC-1677-23", nil)\nt.Run("AC-1677-24", nil)'), fn("TestD", `${nested("x")}\n${nested("y")}`));
  assert.deepEqual(rows({ "a_test.go": file }), [goRow("AC-1677-21, AC-1677-22", "a_test.go", NAME), goRow("AC-1677-23", "a_test.go", TWICE), goRow("AC-1677-24, AC-1677-25", "a_test.go")]);
});

test("AC-1677-3: WHEN two names under one parent differ only by a space and an underscore THEN both are cannot-run", () => {
  const file = go(fn("TestA", 't.Run("AC-1677-31 a b", nil)\nt.Run("AC-1677-32 a_b", nil)\nt.Run("AC-1677-31 a_b", nil)\nt.Run(`AC-1677-33\tc`, nil)\nt.Run("AC-1677-33_c", nil)'));
  assert.deepEqual(rows({ "a_test.go": file }), [goRow("AC-1677-31, AC-1677-33", "a_test.go", TWICE), goRow("AC-1677-32", "a_test.go")]);
});

// Go registers a helper's computed name first, so `-run` selects the helper's body and the literal becomes `AC-1-1#01`.
test("AC-1677-2: WHEN a test calls a helper, a method, another Test or a hook whose t.Run name is computed or a value THEN its literal AC is cannot-run with the name reason", () => {
  const literal = (first) => fn("TestA", `${first}\nt.Run("AC-1-1", f)`);
  const head = {
    "a/a_test.go": go("type suite struct{ name string }\n", "func (s suite) check(t *testing.T) { t.Run(s.name, h) }\n", literal("suite{}.check(t)")),
    "b/b_test.go": go('func helper(t *testing.T) { t.Run("AC-" + "1-1", h) }\n', literal("helper(t)")),
    "c/c_test.go": go(fn("TestB", 't.Run("AC-" + "1-1", h)'), literal("TestB(t)")),
    "d/d_test.go": go("var hook func(*testing.T)\n", "func init() { hook = func(t *testing.T) { t.Run(name, h) } }\n", literal("hook(t)")),
    "e/e_test.go": go("var hook func(*testing.T)\n", fn("TestSet", "hook = func(t *testing.T) { t.Run(name, h) }"), literal("hook(t)")),
  };
  assert.deepEqual(rows(head), ["a", "b", "c", "d", "e"].map((dir) => goRow("AC-1-1", `${dir}/${dir}_test.go`, NAME)));
});

test("AC-1677-2: WHEN another test file in the folder holds a helper or a called Test with a computed t.Run name THEN the folder's literal ACs are cannot-run with the name reason", () => {
  const base = { "a/b_test.go": go('func siblingHelper(t *testing.T) { t.Run("AC-"+"1-5", h) }\n'), "b/b_test.go": go(fn("TestB", 't.Run("AC-"+"1-6", h)')) };
  const head = { "a/c_test.go": go(fn("TestSibling", 'siblingHelper(t)\nt.Run("AC-1-5", f)')), "b/c_test.go": go(fn("TestSibling", 'TestB(t)\nt.Run("AC-1-6", f)')) };
  assert.deepEqual(rows(head, base), [goRow("AC-1-5", "a/c_test.go", NAME), goRow("AC-1-6", "b/c_test.go", NAME)]);
});

// Main gives these files one row for a name it can't read; Go runs each one's computed name as TestA/AC_1_2.
test("AC-1677-2: WHEN a variable or const AC name runs through a t that isn't the function's own (an outer t in a callback, a package-level t, t := x) THEN the file keeps main's row, cannot-run with the name reason", () => {
  const head = {
    "a/a_test.go": go("func f(t *testing.T) {}\n", fn("TestA", 'name := "AC_1_2"\nt.Run("x", func(u *testing.T) { t.Run(name, f) })')),
    "b/b_test.go": go('const AC_1_2 = "AC_1_2"\n', "func f(t *testing.T) {}\n", fn("TestA", 't.Run("x", func(u *testing.T) { t.Run(AC_1_2, f) })')),
    "c/c_test.go": go("var t *testing.T\n", "func f(x *testing.T) {}\n", 'func TestA(x *testing.T) {\nname := "AC_1_2"\nt.Run(name, f)\n}\n'),
    "d/d_test.go": go("func f(t *testing.T) {}\n", 'func TestA(x *testing.T) {\nname := "AC_1_2"\nt := x\nt.Run(name, f)\n}\n'),
  };
  assert.deepEqual(rows(head), ["a", "b", "c", "d"].map((dir) => goRow("—", `${dir}/${dir}_test.go`, NAME)));
});

test("AC-1677-2: WHEN a t.Run sits in another t.Run's arguments, outside its callback THEN it counts under the test, so a second name like it is not unique", () => {
  const file = go("func wrap(ok bool) func(*testing.T) { return nil }\n", fn("TestArg", 't.Run("AC-1-1", wrap(t.Run("AC-1-2", h)))\nt.Run("AC-1-2", f)'));
  assert.deepEqual(rows({ "a_test.go": file }), [goRow("AC-1-1", "a_test.go"), goRow("AC-1-2", "a_test.go", TWICE)]);
});

test("AC-1677-4: WHEN the function has a label or goto, or the call sits in a loop or a plain closure THEN the row is cannot-run with the control-flow reason", () => {
  const file = go(fn("TestA", 'L:\n  t.Run("AC-1677-41", nil)'), fn("TestB", 't.Run("AC-1677-42", nil)\ngoto done\ndone:'),
    fn("TestC", 'for _, tc := range []struct{ name string }{{"x"}} {\n  t.Run("AC-1677-43", nil)\n}'), fn("TestD", 'go func() {\n  t.Run("AC-1677-44", nil)\n}()'),
    fn("TestE", 'if ok {\n  t.Run("AC-1677-45", nil)\n}\nx := T{\n  Name: "n",\n}\nt.Run("AC-1677-46", func(t *testing.T) { t.Run("AC-1677-47", nil) })'),
    'func helper(t *testing.T) { t.Run("AC-1677-48", nil) }\n');
  assert.deepEqual(rows({ "a_test.go": file }), [goRow("AC-1677-41, AC-1677-42, AC-1677-43, AC-1677-44, AC-1677-48", "a_test.go", FLOW), goRow("AC-1677-45, AC-1677-46, AC-1677-47", "a_test.go")]);
});

test("AC-1677-5: WHEN another test file in the folder defines TestMain, or calls Main or MainStart through an import alias or a dot import THEN every AC in the folder is cannot-run with the harness reason", () => {
  const ac = (n) => go(fn(`TestA${n}`, `t.Run("AC-1677-5${n}", nil)`));
  const base = {
    "a/main_test.go": go("func TestMain(m *testing.M) { m.Run() }\n"),
    "b/x_test.go": 'package p\n\nimport tt "testing"\n\nvar _ = tt.MainStart\n',
    "c/x_test.go": 'package p\n\nimport (\n\t"os"\n\t. "testing"\n)\n\nfunc init() { Main(nil, nil, nil, nil); os.Exit(0) }\n',
    "d/x_test.go": 'package p\n\nimport "other"\n\nvar _ = other.Main\n',
  };
  const head = { "a/a_test.go": ac(1), "a/b_test.go": ac(2), "b/a_test.go": ac(3), "c/a_test.go": ac(4), "d/a_test.go": ac(5) };
  const harness = ["a/a_test.go", "a/b_test.go", "b/a_test.go", "c/a_test.go"].map((path, i) => goRow(`AC-1677-5${i + 1}`, path, HARNESS));
  assert.deepEqual(rows(head, base), [...harness, goRow("AC-1677-55", "d/a_test.go")]);
});

test("AC-1677-6: WHEN the file has a build line or an OS or architecture suffix THEN its rows are cannot-run with that reason", () => {
  const ac = (n, head = "") => head + go(fn(`TestA${n}`, `t.Run("AC-1677-6${n}", nil)`));
  const head = { "a_test.go": ac(1, "//go:build linux\n\n"), "b_test.go": ac(2, "// +build linux\n\n"), "c_windows_test.go": ac(3),
    "d_arm64_test.go": ac(4), "e_linux_amd64_test.go": ac(5), "_f_test.go": ac(6), "linux_test.go": ac(7) };
  const left = Object.keys(head).slice(0, -1).map((path, i) => goRow(`AC-1677-6${i + 1}`, path, LEFT_OUT));
  assert.deepEqual(rows(head), [left[5], ...left.slice(0, 5), goRow("AC-1677-67", "linux_test.go")], "Git lists _f_test.go first");
});

test("AC-1677-7: WHEN two test files in one folder define the same top-level test name THEN the ACs under that name are cannot-run", () => {
  const head = { "a/one_test.go": go(fn("TestSame", 't.Run("AC-1677-71", nil)'), fn("TestOther", 't.Run("AC-1677-72", nil)')),
    "b/one_test.go": go(fn("TestTwice", 't.Run("AC-1677-73", nil)'), fn("TestTwice", "")) };
  assert.deepEqual(rows(head, { "a/two_test.go": go(fn("TestSame", "")) }), [goRow("AC-1677-71", "a/one_test.go", TOP), goRow("AC-1677-72", "a/one_test.go"), goRow("AC-1677-73", "b/one_test.go", TOP)]);
});

test("AC-1677-8: WHEN a direct literal check at the merge base sits in a loop at the head, with the same ID and title THEN it gets a row", () => {
  const check = 't.Run("AC-1677-81 keeps its title", nil)';
  const moved = rows({ "a_test.go": go(fn("TestA", `for range 2 {\n  ${check}\n}`)) }, { "a_test.go": go(fn("TestA", check)) });
  assert.deepEqual(moved, [goRow("AC-1677-81", "a_test.go", FLOW)]);
});

test("AC-1677-9: WHEN a check has none of these shapes THEN its reason says Go AC tests aren't run yet and names #1678", () => {
  assert.equal(REASON, "Go AC tests aren't run yet (#1678)");
  assert.deepEqual(rows({ "a_test.go": go(fn("TestA", 't.Run("AC-1677-91", func(t *testing.T) {})')) }), [goRow("AC-1677-91", "a_test.go", REASON)]);
});

test("AC-1677-10: WHEN the blobs read pass the cap THEN the Go table is one cannot-run row, no further blob is read, and the JS rows equal main's", async () => {
  const body = (n) => go(fn(`TestA${n}`, `t.Run("AC-1677-10${n}", nil)`));
  const f = fixture({ head: { ...JS, "a/a_test.go": body(1), "b/b_test.go": body(2), "c/c_test.go": body(3) } });
  const trace = join(tmp("onrails trace-"), "git.log");
  const env = safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TRACE: trace });
  const found = await findGoTests({ top: f.dir, env, mergeBase: git(f.dir, ["rev-parse", "main"]), headSha: f.sha });
  const cap = body(1).length + body(2).length;
  const [write, printed] = [process.stdout.write, []];
  process.stdout.write = (text) => printed.push(text);
  assert.equal(await reportGoTests(found, { cap }).finally(() => (process.stdout.write = write)), true);
  const where = `*_test.go in ${found.range.map((sha) => sha.slice(0, 12)).join("..")}`;
  assert.deepEqual(goRows({ stdout: printed.join("") }), [goRow("—", where, `Go files to read pass the ${cap}-byte read cap`)]);
  const commands = readFileSync(trace, "utf8").split("\n").filter((line) => / built-in: git /.test(line));
  assert.equal(commands.filter((line) => line.includes(" cat-file blob ")).length, 2);
  assert.ok(commands.every((line) => !line.includes(" ls-tree ")), "no folder is listed past the cap");
  assert.ok(pair(f).head.stdout.includes(JS_ROW));
});

test("AC-1677-11: WHEN a pull request changes only JS AC tests THEN stdout, stderr and the exit code equal main's, byte for byte", () => {
  const { head, base, rows: go } = pair(fixture({ head: JS }));
  assert.deepEqual([head.bytes, head.stderr, head.status, go], [base.bytes, base.stderr, base.status, []]);
});

test("AC-1677-12: WHEN the CLI starts through a symlinked folder, or with --preserve-symlinks-main THEN its output equals the output from its real path", unixOnly, () => {
  const f = fixture({ head: JS });
  const [dir, preload] = [tmp("onrails link-"), join(tmp("onrails preload-"), "fail.mjs")];
  symlinkSync(SCRIPTS, join(dir, "scripts"));
  // An unexpected error prints its stack, the one output that holds the script's own path.
  writeFileSync(preload, 'import fs from "node:fs";\nimport { syncBuiltinESMExports } from "node:module";\nfs.statfsSync = () => { throw new Error("forced"); };\nsyncBuiltinESMExports();\n');
  const start = (script, ...flags) => {
    const scratch = tmp("onrails temp-");
    const r = spawnSync(process.execPath, [...flags, "--import", preload, script, "--head", f.sha, "--base", "main"], { cwd: f.dir, encoding: "utf8", env: safeEnv({ TMPDIR: scratch }) });
    return [r.status, r.stdout, r.stderr.split("\n").filter((line) => !line.includes("(node:internal/")).join("\n")]; // Node's own frames vary run to run
  };
  const real = start(join(SCRIPTS, "red-on-main.mjs"));
  assert.match(real[2], /Error: forced\n[^]*red-on-main\.mjs/);
  for (const flags of [[], ["--preserve-symlinks-main"], ["--preserve-symlinks", "--preserve-symlinks-main"]]) assert.deepEqual(start(join(dir, "scripts", "red-on-main.mjs"), ...flags), real, flags.join(" "));
});

test("AC-1677-13: WHEN any Go path runs THEN no go and no package manager starts", unixOnly, () => {
  const [bins, log] = [tmp("onrails bin-"), tmp("onrails log-")];
  for (const tool of ["go", "gofmt", "npm", "npx", "pnpm", "yarn", "corepack"]) {
    writeFileSync(join(bins, tool), '#!/bin/sh\necho x >> "$ONRAILS_SHIM_LOG"\nexit 99\n');
    chmodSync(join(bins, tool), 0o755);
  }
  const head = { "a/a_test.go": go(fn("TestA", 'for range 2 { t.Run("AC-1677-131", nil) }')), "a/b_test.go": "//go:build x\n" + go(fn("TestMain", "")), "b_linux_test.go": "// AC-1677-132\n" };
  const { head: run, rows: found } = pair(fixture({ head }), { bins: [bins], probe: {}, extra: { ONRAILS_SHIM_LOG: join(log, "calls") } });
  assert.equal(found.length, 2);
  assert.ok(run.calls.every((c) => !c.command || c.command === "git"), JSON.stringify(run.calls.map((c) => c.command)));
  assert.ok(run.calls.some((c) => c.args?.includes("ls-tree")), "the folder's other test files were read");
  assert.deepEqual(readdirSync(log), []);
});

test("AC-1677-15: WHEN the skills are synced THEN the copies match", () => {
  const root = join(SCRIPTS, "..", "..", "..", "..");
  const files = ["SKILL.md", ...["red-on-main.mjs", "red-on-main-go.mjs", "red-on-main-go-shape.mjs"].map((name) => `scripts/${name}`)];
  for (const name of files) {
    const master = readFileSync(join(root, ".agents/skills/pr-review", name));
    for (const copy of [".claude", "plugin/cli/kit/files/core/.agents", "plugin/cli/kit/files/core/.claude"]) assert.deepEqual(readFileSync(join(root, copy, "skills/pr-review", name)), master, `${copy} ${name}`);
  }
});
