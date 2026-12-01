import assert from "node:assert/strict";
import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { findCommand } from "../src/system.mjs";
import { tmp } from "./helpers.mjs";
import { inherits } from "./safe-path-scan.mjs";
import { fixture, goTest, GO_MOD, GO_REQUIRED, run } from "./red-on-main-go-fixture.mjs";
import { test } from "node:test";
test("AC-1158-4: Go toolchain lookup passes the safe-PATH scan", () => {
  assert.deepEqual(inherits(readFileSync(new URL(import.meta.url), "utf8")), []);
});

test("AC-1158-1: a new Go AC test fails with its assertion against main's non-test files", GO_REQUIRED, () => {
  const r = run(fixture({
    "test/value.go": "package sample\nfunc value() int { return 1 }\n",
  }, {
    "test/value.go": "package sample\nfunc value() int { return 2 }\n",
    "test/value_test.go": goTest("sample", 'func TestAC_12_3_Foo(t *testing.T) { if value() != 2 { t.Fatal("want value 2") } }'),
  }));
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /^\| AC-12-3 \| red \(assertion\) \| test\/value_test.go \|$/m);
  assert.match(r.output, /want value 2/);
});

test("AC-1158-2: a Go AC test added to an existing test file is listed as green", GO_REQUIRED, () => {
  const old = goTest("sample", 'func TestAC_12_1_Old(t *testing.T) {}');
  const r = run(fixture({
    "value.go": "package sample\nfunc value() int { return 1 }\n",
    "value_test.go": old,
  }, {
    "value_test.go": old + 'func TestAC_12_4_Kept(t *testing.T) { if value() != 1 { t.Fatal("want value 1") } }\n',
  }));
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /^\| AC-12-4 \| green on base .* \| value_test.go \|$/m);
  assert.doesNotMatch(r.output, /^\| AC-12-1 \|/m);
});

test("AC-1158-3: a nested Go AC subtest runs by its full literal name", GO_REQUIRED, () => {
  const r = run(fixture({ "sub/go.mod": GO_MOD, "sub/p.go": "package sample\n" }, {
    "sub/p_test.go": goTest("sample", `func TestParent(t *testing.T) {
      t.Run("group", func(t *testing.T) {
        t.Run("one", func(t *testing.T) {
          t.Run("check AC-12-5 [a].+|$", func(t *testing.T) { t.Fatal("the intended subtest ran") })
          t.Run("check AC-12-5 aa", func(t *testing.T) { t.Skip("a distinct test with the same AC ID") })
          t.Run("check AX-12-5 [a].+|$", func(t *testing.T) { t.Fatal("an unselected sibling ran") })
        })
      })
    }`),
  }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| red \(assertion\) \| sub\/p_test.go \|$/m);
  assert.match(r.output, /the intended subtest ran/);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \(skipped[^\n]*\| sub\/p_test.go \|$/m);
  assert.doesNotMatch(r.output, /an unselected sibling ran/);
});

test("AC-1158-3: Go receives the anchored subtest filter as one argument without a shell", GO_REQUIRED, () => {
  const dir = tmp("onrails-go-argv-");
  const preload = join(dir, "record-go.mjs");
  const log = join(dir, "argv.jsonl");
  // Capture the actual executable and argv at Node's process boundary, after shell handling.
  writeFileSync(preload, `
import { ChildProcess } from "node:child_process";
import { appendFileSync } from "node:fs";
import { basename } from "node:path";

if (basename(process.argv[1] ?? "") === "red-on-main-go-run.mjs") {
  const original = ChildProcess.prototype.spawn;
  ChildProcess.prototype.spawn = function (options) {
    appendFileSync(process.env.ONRAILS_GO_ARGV_LOG, JSON.stringify([options.file, options.args]) + "\\n");
    return original.call(this, options);
  };
}
`);
  const options = [process.env.NODE_OPTIONS, `--require "${preload}"`].filter(Boolean).join(" ");
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    t.Run("AC-12-5 [a].+", func(t *testing.T) {})
  }`) }), { NODE_OPTIONS: options, ONRAILS_GO_ARGV_LOG: log });
  const invocations = readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const [discovery, ...checks] = invocations;
  assert.deepEqual(discovery[1].slice(0, 2), ["go", "run"]);
  assert.match(discovery[1].at(-1), /red-on-main-go-parse-/);
  assert.deepEqual(checks, [
    ["go", ["go", "list", "-json", "./"]],
    ["go", ["go", "test", "-json", "-count=1", "-run", "^TestParent$/^AC-12-5_\\[a\\]\\.\\+$", "./"]],
  ]);
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /^\| AC-12-5 \| green on base \| p_test.go \|$/m);
});

test("AC-1158-4: a Go AC test is cannot-run when go is missing from PATH", () => {
  const bins = tmp("onrails-go-missing-");
  const executable = findCommand("git");
  assert.ok(executable, "git is required to build the fixture");
  symlinkSync(executable, join(bins, basename(executable)));
  const r = run(fixture({ "p.go": "package sample\n" }, {
    "p_test.go": goTest("sample", 'func TestAC_12_6_MissingGo(t *testing.T) {}'),
  }), { PATH: bins });
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| Go \| cannot-run \(go is not on PATH\) \| p_test.go \|$/m);
  assert.match(r.output, /0 green on base/);
});
