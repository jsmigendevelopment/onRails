import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import { calls, fixture, git, GO_REASON, goRow, goRows, JS, JS_ROW, NODE_TEST, pair, start } from "./red-on-main-helpers.mjs";
import { tmp, unixOnly } from "./helpers.mjs";

test("AC-1214-1: Go row assertions see every result, including red and green rows", () => {
  const rows = [
    goRow("AC-1214-7", "sample_test.go"),
    "| AC-1214-7 | green on base | sample_test.go |",
    "| AC-1214-7 | red (assertion) | sample_test.go |",
  ];
  const stdout = [JS_ROW, "", "Go AC discovery", "", "| AC | On main | Test file |", "| --- | --- | --- |", ...rows].join("\n");
  assert.deepEqual(goRows({ stdout }), rows);
});

test("AC-1214-1: reports literal IDs once per changed file, in source order, even in invalid Go", () => {
  const f = fixture({
    base: { "changed_test.go": "// AC-1214-11\n", "deleted_test.go": "// AC-1214-20", "unchanged_test.go": "// AC-1214-21" },
    head: {
      "changed_test.go": String.raw`// AC-1214-11
package sample
func TestNames(t *testing.T) {
  t.Run("prefix" + "AC-1214-12", subtest)
  t.Run(("AC-1214-13"), subtest)
  t.Run("\tAC-1214-14\n", subtest)
  t.Run("AC-" + "1214-22", subtest)
  t.Run("AC\x2d1214-23", subtest)
}
var a = "AC-1214-15"
var b = "AC-1214-11"
`,
      "broken_test.go": "this is invalid Go! AC-1214-16\n",
      "ordinary_test.go": "package sample\n",
      "other.go": "// AC-1214-17",
      "deleted_test.go": null,
    },
  });
  const { head: result } = pair(f);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.deepEqual(goRows(result), [
    goRow("AC-1214-16", "broken_test.go"),
    goRow("AC-1214-11, AC-1214-12, AC-1214-13, AC-1214-14, AC-1214-15", "changed_test.go"),
  ]);
});

test("AC-1214-1: looks up raw path bytes and escapes them in one-line table cells", () => {
  const entries = [
    ["bad-\xff_test.go", Buffer.concat([Buffer.from([0xff]), Buffer.from("AC-1214-31")])],
    ["bad-\xef\xbf\xbd_test.go", "AC-1214-32"],
    ["-odd space\n:pipe|_test.go", "AC-1214-33"],
    ["-plain space_test.go", "AC-1214-34"],
  ];
  const f = fixture({
    stageHead(dir) {
      const records = entries.map(([name, content]) => {
        const oid = git(dir, ["hash-object", "-w", "--stdin"], content);
        return Buffer.from(`100644 ${oid}\t${name}\0`, "latin1");
      });
      git(dir, ["update-index", "-z", "--index-info"], Buffer.concat(records));
    },
  });
  const { head } = pair(f);
  assert.equal(head.status, 0, head.stderr);
  assert.deepEqual(goRows(head), [
    goRow("AC-1214-33", "-odd space\\x0A:pipe\\|_test.go"),
    goRow("AC-1214-34", "-plain space_test.go"),
    goRow("AC-1214-32", "bad-�_test.go"),
    goRow("AC-1214-31", "bad-\\xFF_test.go"),
  ]);
});

test("AC-1214-1: discovers a symlink replaced by a regular file as the only Go change", unixOnly, () => {
  const file = "sample_test.go";
  const js = "check.test.mjs";
  const f = fixture({
    stageBase(dir) {
      for (const path of [file, js]) symlinkSync("target", join(dir, path));
    },
    stageHead(dir) {
      for (const path of [file, js]) unlinkSync(join(dir, path));
      writeFileSync(join(dir, file), "package sample\n// AC-1214-7\n");
      writeFileSync(join(dir, js), JS["test/check.test.mjs"]);
      git(dir, ["add", "--", file, js]);
    },
  });
  assert.deepEqual(git(f.dir, ["diff", "--name-status", "main", f.sha]).split("\n"), [`T\t${js}`, `T\t${file}`]);
  const { head } = pair(f);
  assert.equal(head.status, 0, head.stderr);
  assert.deepEqual(goRows(head), [goRow("AC-1214-7", file)]);
});

test("AC-1214-1: a non-UTF-8 JS test path preserves main's planning error and still reports Go", () => {
  const f = fixture({
    head: { "sample_test.go": "AC-1214-7" },
    stageHead(dir) {
      const oid = git(dir, ["hash-object", "-w", "--stdin"], JS["test/check.test.mjs"]);
      git(dir, ["update-index", "-z", "--index-info"], Buffer.from(`100644 ${oid}\ttest/bad-\xff.test.mjs\0`, "latin1"));
    },
  });
  const { head } = pair(f);
  assert.equal(head.status, 2);
  assert.match(head.stderr, /^red-on-main: git show: .*test\/bad-�\.test\.mjs/m);
  assert.deepEqual(goRows(head), [goRow("AC-1214-7", "sample_test.go")]);
});

test("AC-1214-2: a JS-only diff matches main even if Go listing would fail to spawn", () => {
  const { head, base } = pair(fixture({ head: JS }), { config: { list: { missing: true } } });
  assert.equal(head.status, 0, head.stderr || head.stdout);
  assert.ok(head.stdout.includes(JS_ROW));
  assert.deepEqual(head.stdoutBytes, base.stdoutBytes);
  assert.deepEqual(goRows(head), []);
  assert.equal(calls(head.log).some(({ args }) => args.includes("--raw")), false);
});

test("AC-1214-4: a small Go list limit excludes the much larger non-Go diff and JS still reports", () => {
  const paths = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`a${i}`, "x"]));
  const f = fixture({ head: { ...paths, ...JS, "x_test.go": "// AC-1214-41" } });
  const { head } = pair(f, { config: { limits: { maxFiles: 1 } } });
  assert.ok(head.stdout.includes(JS_ROW), head.stdout);
  assert.deepEqual(goRows(head), [goRow("AC-1214-41", "x_test.go")]);
  const diff = calls(head.log).filter(({ args }) => args?.includes("diff"));
  assert.equal(diff.length, 2);
  assert.equal(diff[0].kind, "sync");
  assert.ok(diff[0].args.includes("--name-status"));
  assert.ok(diff[0].args.includes("--diff-filter=AM"));
  assert.equal(diff[1].kind, "stream");
  assert.ok(diff[1].args.includes("-z") && diff[1].args.includes("--raw"));
  assert.ok(diff[1].args.includes("--no-abbrev") && diff[1].args.includes("--diff-filter=AMT"));
  assert.deepEqual(diff[1].args.slice(-2), ["--", "*_test.go"]);
});

const rawGoEntry = (name, oid) => `:000000 100644 ${"0".repeat(oid.length)} ${oid} A\0${name}\0`;

test("AC-1214-4: split Go list records at the cap are read, and overflow gives one row", () => {
  const f = fixture({ head: { ...JS, "a_test.go": "AC-1214-42", "b_test.go": "AC-1214-43" } });
  const options = { limits: { maxFiles: 2 } };
  const oid = git(f.dir, ["rev-parse", `${f.sha}:a_test.go`]);
  const a = rawGoEntry("a_test.go", oid);
  const b = rawGoEntry("b_test.go", git(f.dir, ["rev-parse", `${f.sha}:b_test.go`]));
  const at = pair(f, { config: { ...options, list: { chunks: [a.slice(0, -8), a.slice(-8, -1), `\0${b}`] } } }).head;
  assert.ok(at.stdout.includes(JS_ROW));
  assert.deepEqual(goRows(at), [goRow("AC-1214-42", "a_test.go"), goRow("AC-1214-43", "b_test.go")]);
  const over = pair(f, { config: { ...options, list: { chunks: [a + b, rawGoEntry("c_test.go", oid)], stall: true } } }).head;
  assert.deepEqual(goRows(over), [goRow("—", "—", "Go test file list was cut")]);
  assert.ok(over.stdout.includes(JS_ROW));
  assertReaped(over.log);
});

test("AC-1214-4: the production Go list limit stops at 10,000 entries", () => {
  const f = fixture({ head: { ...JS, "x_test.go": "AC-1214-45" } });
  const entry = rawGoEntry("x_test.go", git(f.dir, ["rev-parse", `${f.sha}:x_test.go`]));
  const { head } = pair(f, { config: { list: { repeat: [entry, 10_001], stall: true } } });
  assert.ok(head.stdout.includes(JS_ROW));
  assert.deepEqual(goRows(head), [goRow("—", "—", "Go test file list was cut")]);
  assertReaped(head.log);
});

test("AC-1214-4: unterminated, nonzero and failed-spawn Go lists preserve the JS exit", () => {
  const brokenJs = { "test/check.test.mjs": NODE_TEST + 'test("AC-9-1: cannot run", () => { throw new TypeError("broken"); });\n' };
  const f = fixture({ head: { ...brokenJs, "a_test.go": "AC-1214-46" } });
  const entry = rawGoEntry("a_test.go", git(f.dir, ["rev-parse", `${f.sha}:a_test.go`]));
  for (const list of [{ chunks: [entry.slice(0, -1)] }, { status: 1 }, { missing: true }]) {
    const { head } = pair(f, { config: { list } });
    assert.equal(head.status, 1, head.stderr);
    assert.match(head.stdout, /\| AC-9-1 \| cannot-run \(TypeError: broken/);
    assert.deepEqual(goRows(head), [goRow("—", "—", "could not list Go test files")]);
  }
});

test("AC-1214-3: reads a 1 MiB Go blob alongside JS and reports oversized and unreadable files once", () => {
  const size = 1024 * 1024;
  const id = "AC-1214-51";
  const f = fixture({ head: { ...JS, "a_test.go": "x".repeat(size - id.length) + id, "b_test.go": "x".repeat(size + 1) },
    stageHead(dir) {
      const commit = git(dir, ["rev-parse", "HEAD"]);
      git(dir, ["update-index", "--add", "--cacheinfo", `160000,${commit},c_test.go`]);
    },
  });
  const { head } = pair(f);
  assert.ok(head.stdout.includes(JS_ROW));
  assert.deepEqual(goRows(head), [goRow(id, "a_test.go"), goRow("—", "b_test.go"), goRow("—", "c_test.go")]);
});

test("AC-1214-4: a lying size header cannot let a blob exceed the Go byte cap", () => {
  const f = fixture({ head: { ...JS, "over_test.go": "AC-1214-55" } });
  const oid = git(f.dir, ["rev-parse", `${f.sha}:over_test.go`]);
  const { head } = pair(f, { config: { blobs: { [oid]: { bytes: 1024 * 1024 + 1, stall: true } } } });
  assert.ok(head.stdout.includes(JS_ROW));
  assert.deepEqual(goRows(head), [goRow("—", "over_test.go")]);
  assertReaped(head.log);
});

test("AC-1214-4: a timed-out Go stream is reaped and JS results survive", () => {
  const f = fixture({ head: { ...JS, "stall_test.go": "AC-1214-56" } });
  const { head } = pair(f, { config: { list: { stall: true }, limits: { commandMs: 600 } } });
  assert.ok(head.stdout.includes(JS_ROW));
  assert.deepEqual(goRows(head), [goRow("—", "—", "could not list Go test files")]);
  assertReaped(head.log);
});

function assertReaped(log) {
  const pids = calls(log).flatMap(({ transportPid }) => transportPid ? [transportPid] : []);
  assert.equal(pids.length, 1);
  assert.throws(() => process.kill(pids[0], 0), { code: "ESRCH" });
}

test("AC-1214-3: JS still receives added and changed Go fixtures, including one over the discovery cap", () => {
  const large = "AC-1214-61".padEnd(1024 * 1024 + 1, "x");
  const f = fixture({
    base: { "test/data/edited_test.go": "old" },
    head: {
      "test/data/edited_test.go": "AC-1214-60",
      "test/data/added_test.go": large,
      "test/check.test.mjs": NODE_TEST + `
import { readFileSync } from "node:fs";
test("AC-9-1: fixtures", () => {
  const get = (file) => readFileSync(new URL("./data/" + file, import.meta.url), "utf8");
  assert.equal(get("edited_test.go"), "AC-1214-60");
  assert.equal(get("added_test.go"), "AC-1214-61".padEnd(1024 * 1024 + 1, "x"));
});
`,
    },
  });
  const { head } = pair(f);
  assert.ok(head.stdout.includes(JS_ROW));
  assert.deepEqual(goRows(head), [goRow("—", "test/data/added_test.go"), goRow("AC-1214-60", "test/data/edited_test.go")]);
});

test("AC-1214-3: a rejected Go-named fixture preserves the symlink guard and still gets a Go row", unixOnly, () => {
  const f = fixture({ head: { ...JS, "test/link/x_test.go": "AC-1214-62" } });
  const outside = tmp("onrails outside-");
  mkdirSync(join(f.dir, "test"));
  symlinkSync(outside, join(f.dir, "test", "link"));
  git(f.dir, ["add", "-A"]);
  git(f.dir, ["commit", "-qm", "symlink on main"]);
  const { head } = pair(f);
  assert.equal(head.status, 2);
  assert.equal(head.stderr, "red-on-main: test/link/x_test.go goes through a symlink (test/link) on the base, so it was not copied\n");
  assert.deepEqual(goRows(head), [goRow("AC-1214-62", "test/link/x_test.go")]);
  assert.deepEqual(readdirSync(outside), []);
  assert.equal(git(f.dir, ["worktree", "list", "--porcelain"]).split("worktree ").length, 2);
});

test("AC-1214-3: a failed JS copy keeps main's diagnostic and exit while Go reports its independent read", () => {
  const file = "test/fixture_test.go";
  const f = fixture({ head: { ...JS, [file]: "AC-1214-63" } });
  const { head } = pair(f, { config: { copyFailure: file } });
  assert.equal(head.status, 2);
  assert.equal(head.stderr, "red-on-main: git cat-file: fixture copy read failed\n");
  assert.deepEqual(goRows(head), [goRow("AC-1214-63", file)]);
});

test("AC-1214-5: Go-only and Vitest-only evaluation create no worktree and start no runner", () => {
  const bundle = { "cli/scripts/bundle.mjs": 'throw new Error("unexpected bundle");' };
  const vitest = { "spec/check.test.mjs": 'import { it } from "vitest";\nit("AC-9-2: pack", () => {});' };
  for (const headFiles of [{ "x_test.go": "AC-1214-64" }, vitest, { ...vitest, "x_test.go": "AC-1214-64" }]) {
    const f = fixture({ base: bundle, head: headFiles });
    const { head, base } = pair(f, { config: {} });
    assert.equal(head.status, 0);
    const headCalls = calls(head.log);
    assert.ok(headCalls.every(({ command, args }) => command === "git" && !args.includes("worktree")));
    assert.deepEqual(headCalls.filter(({ kind }) => kind === "sync"), calls(base.log));
    assert.deepEqual(goRows(head), "x_test.go" in headFiles ? [goRow("AC-1214-64", "x_test.go")] : []);
  }
  const skill = readFileSync(new URL("../../.agents/skills/pr-review/SKILL.md", import.meta.url), "utf8");
  assert.ok(skill.includes(GO_REASON));
  assert.match(skill, /one row per added or changed `_test\.go` file/);
});

test("AC-1214-4: signals during Go discovery stop the active child after JS reports", unixOnly, async () => {
  const f = fixture({ head: { ...JS, "x_test.go": "AC-1214-65" } });
  for (const [signal, status] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
    const { child, scratch, log } = start(f, { config: { list: { stall: true } } });
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    const closed = new Promise((resolve) => child.once("close", resolve));
    try {
      for (let tries = 0; tries < 200 && (!existsSync(log) || !calls(log).some((x) => x.transportPid)); tries++) await sleep(20);
      assert.ok(calls(log).some((x) => x.transportPid), stderr);
      child.kill(signal);
      const code = await Promise.race([closed, sleep(3_000, "timeout", { ref: false })]);
      assert.equal(code, status, stderr);
      assert.ok(stdout.includes(JS_ROW));
      assert.doesNotMatch(stdout, /Go AC discovery/);
      assert.deepEqual(readdirSync(scratch), []);
      assertReaped(log);
    } finally {
      child.kill("SIGKILL");
    }
  }
});
