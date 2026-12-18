// #1214: red-on-main lists changed Go AC tests as cannot-run and never runs them. Each test names its plan matrix row;
// pair() compares head with main's evaluator on the same commits.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, readdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { tmp, unixOnly } from "./helpers.mjs";
import { BASE_FILES, baseData, fixture, git, goRow, JS, JS_ROW, NODE_TEST, pair, REASON } from "./red-on-main-go-helpers.mjs";

const NOT_PLAIN = "AC name not a plain literal";
const NO_ENTRY = "could not read the Go file's Git entry";
const UNREAD = "a test file in this folder could not be read"; // #1677: a sibling it can't read may hold a TestMain
const MIB = 1024 * 1024;
const goFunc = (body) => `package sample\nfunc TestNames(t *testing.T) {\n  ${body}\n}\n`;
const run = (name) => goFunc(`t.Run(${name}, func(t *testing.T) {})`);
const listings = (calls) => calls.filter((c) => c.kind === "stream" && c.args?.includes("diff"));
const oidOf = (f, path) => git(f.dir, ["rev-parse", `${f.sha}:${path}`]);
const addRaw = (dir, entries) => git(dir, ["update-index", "-z", "--index-info"], Buffer.concat(entries.map(([name, content]) => {
  const oid = git(dir, ["hash-object", "-w", "--stdin"], content);
  return Buffer.from(`100644 ${oid}\t${name}\0`, "latin1");
})));

test("B1: the staged base evaluator is 1b4409c5's, byte for byte, and runs without that commit", () => {
  const blobs = ["e44476060b07c1ea21edd9ac30b7bf92a976df9c", "1c98779091a23c187eee0cea98c09c0d75230c4a", "1590277db5efe5fb0db1b4e919fb39c536f2059d"];
  const actual = BASE_FILES.map((name) => {
    const data = readFileSync(baseData(name));
    return createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
  });
  assert.deepEqual(actual, blobs);
  const { base } = pair(fixture({ head: JS }));
  assert.ok(base.stdout.includes(JS_ROW), base.stdout);
});

test("J1 AC-1214-2: WHEN only JS tests change THEN the output and exit equal main's and no Go object listing runs", () => {
  const one = (name, body) => ({ [`test/${name}.test.mjs`]: NODE_TEST + body });
  const helper = { "test/helper.test.mjs": "export const value = 1;\n" };
  const bundle = { "cli/scripts/bundle.mjs": "process.exit(3);\n" };
  for (const [files, status, expected, base] of [
    [{}, 0, /adds no AC test/],
    [JS, 0, /AC-9-1 \| green on base/],
    [one("red", 'test("AC-9-2: red", async (t) => { await t.test("nested", () => assert.equal(1, 2)); });'), 0, /AC-9-2 \| red/],
    [one("gone", 'test("AC-9-3: missing", async () => { await import("./absent.mjs"); });'), 1, /AC-9-3 \| cannot-run/],
    [{ "spec/pack.test.mjs": 'import { it } from "vitest";\nit("AC-9-4: pack", () => {});' }, 0, /not run \(vitest/],
    [{ "test/helper.test.mjs": "export const value = 2;\n", ...JS }, 0, /main's own version of it stays/, helper],
    [JS, 0, /bundling main failed/, bundle],
  ]) {
    const { head, rows } = pair(fixture({ base, head: files }), { probe: { rules: [{ when: ["--raw"], status: 1 }] } });
    assert.equal(head.status, status, head.stderr);
    assert.match(head.stdout, expected);
    assert.deepEqual(rows, []);
    assert.equal(listings(head.calls).length, 1);
  }
});

test("J2 AC-1214-3: WHEN Go files are JS fixtures THEN JS still reads their full bytes and each gets one Go row", () => {
  const large = "AC-1214-61".padEnd(MIB + 1, "x");
  const f = fixture({
    base: { "test/data/edited_test.go": "old" },
    head: {
      "test/data/edited_test.go": "AC-1214-60",
      "test/data/added_test.go": large,
      "test/check.test.mjs": NODE_TEST + `import { readFileSync } from "node:fs";
test("AC-9-1: runs", () => {
  const get = (file) => readFileSync(new URL("./data/" + file, import.meta.url), "utf8");
  assert.equal(get("edited_test.go"), "AC-1214-60");
  assert.equal(get("added_test.go"), "AC-1214-61".padEnd(${MIB + 1}, "x"));
});
`,
    },
  });
  const { head, rows } = pair(f);
  assert.ok(head.stdout.includes(JS_ROW), head.stdout);
  assert.deepEqual(rows, [goRow("—", "test/data/added_test.go", "Go file is over 1 MiB"), goRow("AC-1214-60", "test/data/edited_test.go", UNREAD)]);
});

test("D1a AC-1214-1: WHEN Go tests name AC IDs THEN each file gets one cannot-run row with its literal IDs, in source order", () => {
  const f = fixture({
    base: { "changed_test.go": "// AC-1214-11\n", "deleted_test.go": "// AC-1214-20", "unchanged_test.go": "// AC-1214-21" },
    head: {
      "changed_test.go": '// AC-1214-11\nvar a = "AC-1214-15"\nvar b = "AC-1214-11"\nvar c = "AC-" + "1214-22"\n// AC-1214-12\n',
      "broken_test.go": "this is invalid Go! AC-1214-16\n",
      "ordinary_test.go": "package sample\n",
      "other.go": "// AC-1214-17",
      "deleted_test.go": null,
    },
  });
  const { head, rows } = pair(f);
  assert.equal(head.status, 1, "a Go cannot-run row exits as main does for one");
  assert.deepEqual(rows, [goRow("AC-1214-16", "broken_test.go"), goRow("AC-1214-11, AC-1214-15, AC-1214-12", "changed_test.go")]);
});

test("D1a AC-1214-1: WHEN a symlink becomes a regular Go file THEN it is discovered", unixOnly, () => {
  const f = fixture({
    stageBase: (dir) => symlinkSync("target", join(dir, "sample_test.go")),
    stageHead(dir) {
      unlinkSync(join(dir, "sample_test.go"));
      writeFileSync(join(dir, "sample_test.go"), "// AC-1214-7\n");
      git(dir, ["add", "-A"]);
    },
  });
  assert.deepEqual(pair(f).rows, [goRow("AC-1214-7", "sample_test.go")]);
});

test("D1b AC-1214-1: WHEN a t.Run name is parenthesised or joined THEN its file gets the not-a-plain-literal row", () => {
  const f = fixture({ head: { "a_test.go": run('("AC-1214-1")'), "b_test.go": run('("AC-1214-3" + " suffix")') } });
  assert.deepEqual(pair(f).rows, [goRow("AC-1214-1", "a_test.go", NOT_PLAIN), goRow("AC-1214-3", "b_test.go", NOT_PLAIN)]);
});

test("D1c AC-1214-1: WHEN a name needs evaluating THEN no ID is worked out; plain literals and comments stay plain", () => {
  // A non-plain name counts only in a file that holds an AC pattern; the underscore form adds no ID to the row.
  const marked = (source) => `// AC_1214_2\n${source}`;
  const f = fixture({
    head: {
      "a_test.go": marked(run("name")),
      "b_test.go": marked(run('fmt.Sprintf("AC-%d-%d", 1214, 4)')),
      "c_test.go": marked(run('"AC-1214-" + n')),
      "d_test.go": marked(run('"AC\\x2d1214-23"')),
      "e_test.go": marked(run('"\\101C-1214-24"')),
      "f_test.go": "func TestAC_1214_9(t *testing.T) {}\n",
      "g_test.go": marked(goFunc("t /* c */ .\n  Run (tc.name, f)")),
      "h_test.go": goFunc('// t.Run(name, f)\n  s := "t.Run(x)"\n  t.Run("AC-1214-5 \\"q\\" \\\\x\\n", f)\n  t.Run(`AC-1214-6 \\x`, f)').replace("TestNames", "TestPlain"),
      "i_test.go": marked(run('"plain"')),
    },
  });
  const unclear = ["a", "b", "c", "d", "e", "f", "g"].map((name) => goRow("—", `${name}_test.go`, NOT_PLAIN));
  assert.deepEqual(pair(f).rows, [...unclear, goRow("AC-1214-5, AC-1214-6", "h_test.go")]);
});

const table = (name) => goFunc(`for _, tc := range []struct{ name string }{{${name}}} {\n    t.Run(tc.name, func(t *testing.T) {})\n  }`);

test("D1e AC-1214-1: WHEN a table-driven test's table holds an AC ID THEN its file gets the not-a-plain-literal row", () => {
  const f = fixture({ head: { "table_test.go": table('"AC-1214-7 adds"') } });
  assert.deepEqual(pair(f).rows, [goRow("AC-1214-7", "table_test.go", NOT_PLAIN)]);
});

test("D1f AC-1214-1: WHEN a table-driven test holds no AC ID anywhere THEN it gets no row", () => {
  const { head, rows } = pair(fixture({ head: { "table_test.go": table('"adds"') } }));
  assert.deepEqual(rows, []);
  assert.equal(head.status, 0, head.stderr);
});

test("D1d AC-1214-4: WHEN a Go file ends inside a literal or comment THEN a row names it", () => {
  const f = fixture({ head: { "a_test.go": 'var s = "never ends\n', "b_test.go": "/* never ends", "c_test.go": "/* AC-1214-8" } });
  const reason = "Go file could not be parsed";
  assert.deepEqual(pair(f).rows, [goRow("—", "a_test.go", reason), goRow("—", "b_test.go", reason), goRow("AC-1214-8", "c_test.go")]);
});

test("D2 AC-1214-3: WHEN the JS diff, planning or copy fails THEN main's error stays and the Go row is intact", () => {
  const file = "test/fixture_test.go";
  const f = fixture({ base: { "test/check.test.mjs": "// old\n" }, head: { ...JS, [file]: "AC-1214-63" } });
  const diff = { kind: "sync", when: ["--name-status"], status: null };
  for (const [rule, stderr] of [
    [{ ...diff, error: "spawnSync git ENOENT" }, /git diff: spawnSync git ENOENT/],
    [{ ...diff, stdout: "A\0test/check.test.mjs\0A\0test/par", error: "spawnSync git ENOBUFS" }, /git diff: spawnSync git ENOBUFS/],
    [{ kind: "sync", when: ["show"], status: 1, stderr: "show failed" }, /git show: show failed/],
    [{ kind: "sync", when: ["blob", file], status: 1, stderr: "copy failed" }, /git cat-file: copy failed/],
  ]) {
    const { head, rows } = pair(f, { probe: { rules: [rule] } });
    assert.equal(head.status, 2);
    assert.match(head.stderr, stderr);
    assert.deepEqual(rows, [goRow("AC-1214-63", file)]);
    const at = (match) => head.calls.findIndex((c) => c.args?.includes(match));
    assert.ok(at("--name-only") >= 0 && at("--name-only") < at("--name-status"), "Go is listed before the JS diff");
  }
});

test("D3 AC-1214-4: WHEN a Go listing is split, cut, broken or fails THEN known paths keep rows and an unknown set is named", () => {
  const broken = { "test/check.test.mjs": NODE_TEST + 'test("AC-9-1: cannot run", () => { throw new TypeError("broken"); });\n' };
  const f = fixture({ head: { ...broken, "a_test.go": "AC-1214-41", "b_test.go": "AC-1214-42" } });
  const entry = (name) => `:000000 100644 ${"0".repeat(40)} ${oidOf(f, name)} A\0${name}\0`;
  const [a, b] = [entry("a_test.go"), entry("b_test.go")];
  const names = (fault) => ({ when: ["--name-only"], ...fault });
  const raw = (fault) => ({ when: ["--raw"], ...fault });
  const both = [goRow("AC-1214-41", "a_test.go"), goRow("AC-1214-42", "b_test.go")];
  const noEntry = ["a_test.go", "b_test.go"].map((path) => goRow("—", path, NO_ENTRY));
  const scope = (reason) => goRow("—", `*_test.go in ${git(f.dir, ["rev-parse", "main"]).slice(0, 12)}..${f.sha.slice(0, 12)}`, reason);
  const cut = "Go test file list was cut";
  const failed = "could not list Go test files";
  for (const [label, rules, expected] of [
    ["split chunks", [names({ chunks: ["a_te", "st.go\0b_test.go", "\0"] }), raw({ chunks: [a.slice(0, 9), a.slice(9, -1), `\0${b}`] })], both],
    ["exactly at the record cap", [names({ repeat: ["a_test.go\0", 10_000] }), raw({ repeat: [a, 10_000] })], [both[0]]],
    ["record cap",[names({ repeat: ["a_test.go\0", 10_001], stall: true }), raw({ repeat: [a, 10_001], stall: true })], [scope(cut), both[0]]],
    ["byte cap", [names({ chunks: ["a_test.go\0"], repeat: ["x".repeat(1024), 17_000] }), raw({ status: 1 })], [scope(cut), noEntry[0]]],
    ["names fail, metadata whole", [names({ chunks: ["a_test.go\0"], status: 1 })], both],
    ["metadata truncated", [raw({ chunks: [a.slice(0, -1)] })], noEntry],
    ["metadata malformed", [raw({ chunks: ["garbage\0a_test.go\0"] })], noEntry],
    ["metadata nonzero after a record", [raw({ chunks: [a], status: 1 })], [goRow("AC-1214-41", "a_test.go", UNREAD), noEntry[1]]],
    ["metadata spawn failure", [raw({ missing: true })], noEntry],
    ["both spawn failures", [names({ missing: true }), raw({ missing: true })], [scope(failed)]],
    ["both nonzero with a record", [names({ chunks: ["a_test.go\0"], status: 1 }), raw({ status: 1 })], [scope(failed), noEntry[0]]],
    ["names malformed", [names({ chunks: ["nope\0"] }), raw({ status: 1 })], [scope(failed)]],
    ["both time out", [names({ stall: true }), raw({ stall: true })], [scope("timed out listing Go test files")]],
  ]) {
    const { head, rows } = pair(f, { probe: { rules, shortMs: 700 } });
    assert.equal(head.status, 1, label);
    assert.match(head.stdout, /\| AC-9-1 \| cannot-run \(TypeError: broken/, label);
    assert.deepEqual(rows, expected, label);
    for (const { fake } of head.calls) if (fake) assert.throws(() => process.kill(fake, 0), { code: "ESRCH" }, label);
  }
});

test("D3 AC-1214-4: WHEN many other files change THEN they don't count against the Go list cap", () => {
  const f = fixture({
    head: { ...JS, "x_test.go": "AC-1214-45" },
    stageHead(dir) {
      const oid = git(dir, ["hash-object", "-w", "--stdin"], "x");
      git(dir, ["update-index", "-z", "--index-info"], Array.from({ length: 10_001 }, (_, i) => `100644 ${oid}\tbulk/${i}\0`).join(""));
    },
  });
  const { head, rows } = pair(f, { probe: {} });
  assert.deepEqual(rows, [goRow("AC-1214-45", "x_test.go")]);
  for (const { args } of listings(head.calls)) assert.deepEqual(args.slice(-2), ["--", "*_test.go"]);
});

test("D4 AC-1214-4: WHEN sizing or reading one Go file fails THEN one row names it and later files are still read", () => {
  const f = fixture({ head: { ...JS, "a_test.go": "AC-1214-51", "b_test.go": "AC-1214-52" } });
  const oid = oidOf(f, "a_test.go");
  const size = (fault) => ({ when: ["cat-file", "-s", oid], ...fault });
  const blob = (fault) => ({ when: ["cat-file", "blob", oid], ...fault });
  const late = "timed out reading the Go file";
  for (const [rule, reason] of [
    [size({ missing: true }), "could not size the Go file"],
    [size({ status: 1 }), "could not size the Go file"],
    [size({ chunks: ["not a size\n"] }), "could not size the Go file"],
    [size({ stall: true }), late],
    [blob({ missing: true }), "could not read the Go file"],
    [blob({ status: 1 }), "could not read the Go file"],
    [blob({ chunks: ["AC"] }), "could not read the Go file"],
    [blob({ stall: true }), late],
    [blob({ repeat: ["x", MIB + 1], stall: true }), "Go file is over 1 MiB"],
  ]) {
    const { head, rows } = pair(f, { probe: { rules: [rule], shortMs: 700 } });
    assert.ok(head.stdout.includes(JS_ROW));
    assert.deepEqual(rows, [goRow("—", "a_test.go", reason), goRow("AC-1214-52", "b_test.go", UNREAD)], JSON.stringify(rule));
  }
});

test("D4 AC-1214-4: the 1 MiB limit is inclusive; oversized files, submodules and symlinks get a row without a read", unixOnly, () => {
  const id = "AC-1214-53";
  const f = fixture({
    head: { ...JS, "a_test.go": "x".repeat(MIB - id.length) + id, "b_test.go": "x".repeat(MIB + 1), "e_test.go": "AC-1214-54" },
    stageHead(dir) {
      git(dir, ["update-index", "--add", "--cacheinfo", `160000,${git(dir, ["rev-parse", "HEAD"])},c_test.go`]);
      symlinkSync("AC-1214-99", join(dir, "d_test.go"));
      git(dir, ["add", "d_test.go"]);
    },
  });
  const { head, rows } = pair(f, { probe: {} });
  assert.deepEqual(rows, [
    goRow(id, "a_test.go", UNREAD),
    goRow("—", "b_test.go", "Go file is over 1 MiB"),
    goRow("—", "c_test.go", "Go test path is not a regular file"),
    goRow("—", "d_test.go", "Go test file is a symlink"),
    goRow("AC-1214-54", "e_test.go", UNREAD),
  ]);
  const link = oidOf(f, "d_test.go");
  assert.ok(head.calls.every((c) => !c.args?.includes(link)), "the symlink's target is never read");
});

test("G1: discovery diffs merge base to head from a linked checkout, with decoy Git variables and tags", () => {
  const f = fixture({
    base: { "src/value": "merge base", "run/sub/keep": "", "x_test.go": "old" },
    later: { "src/value": "base tip", "y_test.go": "AC-1214-90" },
    head: {
      "x_test.go": "AC-1214-91",
      "test/check.test.mjs": NODE_TEST + 'import { readFileSync } from "node:fs";\ntest("AC-9-1: runs", () => assert.equal(readFileSync("src/value", "utf8"), "base tip"));\n',
    },
  });
  git(f.dir, ["tag", "-am", "head tag", "head-tag", f.sha]);
  git(f.dir, ["tag", "-am", "base tag", "base-tag"]);
  git(f.dir, ["update-ref", "refs/remotes/origin/main", "main"]);
  const linked = join(tmp("onrails linked-"), "linked");
  git(f.dir, ["worktree", "add", "-q", "--detach", linked, "main"]);
  const trees = git(f.dir, ["worktree", "list", "--porcelain"]);
  const decoy = fixture();
  const index = readFileSync(join(decoy.dir, ".git", "index"));
  const options = { cwd: join(linked, "run", "sub"), probe: {},
    extra: { GIT_DIR: join(decoy.dir, ".git"), GIT_INDEX_FILE: join(decoy.dir, ".git", "index"), GIT_WORK_TREE: decoy.dir } };
  for (const refs of [["--head", "head-tag", "--base", "base-tag"], ["--head", "head-tag"]]) {
    const { head, rows } = pair(f, { ...options, refs });
    assert.ok(head.stdout.includes(JS_ROW), head.stdout);
    assert.deepEqual(rows, [goRow("AC-1214-91", "x_test.go")]);
    assert.deepEqual(listings(head.calls)[0].args.slice(-4, -2), [git(f.dir, ["merge-base", "main", f.sha]), f.sha]);
  }
  const { head, rows } = pair(f, { ...options, refs: ["--head", "missing-tag"] });
  assert.equal(head.status, 2);
  assert.match(head.stderr, /^red-on-main: git rev-parse:/);
  assert.deepEqual(rows, []);
  assert.equal(git(f.dir, ["worktree", "list", "--porcelain"]), trees);
  assert.deepEqual(readFileSync(join(decoy.dir, ".git", "index")), index);
});

test("G2: hooks, fsmonitor and diff helpers stay idle, and objects are read by ID without cat-file -z", unixOnly, () => {
  const f = fixture({ base: { ".gitattributes": "*_test.go diff=sentinel\n" }, head: { ...JS, "x_test.go": "AC-1214-92" } });
  const called = join(f.dir, ".git", "called");
  const trap = join(f.dir, ".git", "hooks", "post-checkout");
  writeFileSync(trap, `#!/bin/sh\nprintf x >> '${called}'\n`);
  chmodSync(trap, 0o755);
  for (const [key, value] of [["core.fsmonitor", trap], ["diff.sentinel.command", trap], ["diff.sentinel.textconv", trap], ["diff.external", trap], ["diff.renames", "true"]]) {
    git(f.dir, ["config", key, value]);
  }
  const { head, rows } = pair(f, { probe: { rules: [{ when: ["cat-file", "-z"], status: 129 }] } });
  assert.ok(head.stdout.includes(JS_ROW), head.stdout);
  assert.deepEqual(rows, [goRow("AC-1214-92", "x_test.go")]);
  assert.equal(existsSync(called), false);
  for (const { args } of listings(head.calls)) {
    assert.deepEqual(args.slice(0, 4), ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"]);
    for (const flag of ["--no-renames", "--no-ext-diff", "--no-textconv", "-z"]) assert.ok(args.includes(flag), flag);
  }
  const reads = head.calls.filter((c) => c.kind === "stream" && c.args?.includes("cat-file"));
  assert.deepEqual(reads.map((c) => c.args.at(-1)), [oidOf(f, "x_test.go"), oidOf(f, "x_test.go")]);
});

test("O1: raw, odd and non-UTF-8 Git paths each show as one unambiguous table cell, beside a nested package", () => {
  const entries = [
    ["-odd space\n:pipe|_test.go", "AC-1214-31"],
    ["a\\x0A_test.go", "AC-1214-32"],
    ["bad-\xef\xbf\xbd_test.go", "AC-1214-33"],
    ["bad-\xff_test.go", Buffer.concat([Buffer.from([0xff]), Buffer.from("AC-1214-34")])],
    ["md*[x]`<a>_test.go", "AC-1214-35"],
  ];
  const f = fixture({
    base: { "sp ace π/package.json": '{"type":"module"}' },
    head: {
      "sp ace π/test/check.test.mjs": NODE_TEST + 'test("AC-9-1: runs", () => assert.ok(process.cwd().endsWith("sp ace π")));\n',
    },
    stageHead: (dir) => addRaw(dir, entries),
  });
  const { head, rows } = pair(f);
  assert.match(head.stdout, /\| AC-9-1 \| green on base \|/);
  assert.deepEqual(rows, [
    goRow("AC-1214-31", "-odd space\\x0A:pipe\\|_test.go"),
    goRow("AC-1214-32", "a\\\\x0A_test.go"),
    goRow("AC-1214-33", "bad-�_test.go"),
    goRow("AC-1214-34", "bad-\\xFF_test.go"),
    goRow("AC-1214-35", "md\\*\\[x\\]\\`\\<a\\>_test.go"),
  ]);
});

test("P1 AC-1214-5: no go or package manager starts; Go-only and Vitest-only runs make no worktree", unixOnly, () => {
  const [bins, prefix, corepack, log] = ["bin", "prefix", "corepack", "log"].map((name) => tmp(`onrails ${name}-`));
  for (const tool of ["npm", "npx", "pnpm", "yarn", "corepack", "go"]) {
    writeFileSync(join(bins, tool), '#!/bin/sh\necho x >> "$ONRAILS_SHIM_LOG"\nexit 99\n');
    chmodSync(join(bins, tool), 0o755);
  }
  const options = { bins: [bins], probe: {}, extra: { ONRAILS_SHIM_LOG: join(log, "calls"), npm_config_prefix: prefix, COREPACK_HOME: corepack } };
  const bundle = { "cli/scripts/bundle.mjs": "" };
  const vitest = { "spec/check.test.mjs": 'import { it } from "vitest";\nit("AC-9-2: pack", () => {});' };
  const go = { "x_test.go": "AC-1214-64" };
  const both = pair(fixture({ base: bundle, head: { ...JS, ...go } }), options);
  const launched = both.head.calls.filter((c) => c.command && c.command !== "git");
  assert.deepEqual(launched.map((c) => basename(c.command)), [basename(process.execPath), basename(process.execPath)]);
  assert.match(launched[0].args[0], /bundle\.mjs$/);
  assert.deepEqual(launched[1].args.slice(0, 2), ["--test", "--test-reporter=tap"]);
  for (const files of [go, vitest, { ...vitest, ...go }]) {
    const { head, rows } = pair(fixture({ base: bundle, head: files }), options);
    assert.ok(head.calls.every((c) => !c.command || (c.command === "git" && !c.args.includes("worktree"))));
    assert.deepEqual(rows, "x_test.go" in files ? [goRow("AC-1214-64", "x_test.go")] : []);
  }
  for (const dir of [log, prefix, corepack]) assert.deepEqual(readdirSync(dir), []);
});

test("AC-1214-1: pr-review's instructions describe the Go rows", () => {
  // The Go rows are described in the acceptance evidence reference pr-review loads at step 1 (#2687).
  const skill = readFileSync(new URL("../../.agents/skills/pr-review/references/acceptance-evidence.md", import.meta.url), "utf8");
  for (const words of [REASON, NOT_PLAIN]) assert.ok(skill.includes(words), words);
});
