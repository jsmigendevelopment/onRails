// #1158: show what a Go AC test does on main using local modules with no dependencies.
import assert from "node:assert/strict";
import { accessSync, constants, statSync, symlinkSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findCommand } from "../src/system.mjs";
import { execFileSync, spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { test } from "node:test";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pr-review/scripts/red-on-main.mjs", import.meta.url));
const GO = findGo();
const GO_REQUIRED = { skip: GO ? false : "Go executable not found. Set ONRAILS_TEST_GO to its full path." };
const GO_MOD = "module example.invalid/check\n\ngo 1.20\n";
const git = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
  cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }),
});

function findGo() {
  const windows = process.platform === "win32";
  const name = windows ? "go.exe" : "go";
  const home = userInfo().homedir;
  return [
    process.env.ONRAILS_TEST_GO,
    ...(windows ? [] : ["/usr/local/go/bin/go", "/usr/lib/go/bin/go"]),
    join(home, ".local", "go", "bin", name),
    join(home, "go", "bin", name),
    ...(windows ? ["C:\\Program Files\\Go\\bin\\go.exe"] : []),
    // Keep Go installed in the preload's system folders, such as /usr/bin.
    ...process.env.PATH.split(delimiter).map((dir) => join(dir, name)),
  ].find((file) => {
    if (!file || !isAbsolute(file)) return false;
    try {
      if (!statSync(file).isFile()) return false;
      accessSync(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

function fixture(main, head) {
  const dir = tmp("onrails-go-repo-");
  git(dir, "init", "-q", "-b", "main");
  for (const [path, source] of Object.entries({ "go.mod": GO_MOD, ...main })) put(dir, path, source);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "main");
  git(dir, "switch", "-qc", "head");
  for (const [path, source] of Object.entries(head)) put(dir, path, source);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "head");
  return dir;
}

function run(dir, extra = {}) {
  const scratch = tmp("onrails-go-scratch-");
  const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, "--head", "head", "--base", "main"], {
    cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: safeEnv({ TMPDIR: scratch, TMP: scratch, TEMP: scratch, ...extra }, { bins: GO ? [dirname(GO)] : [] }),
  });
  return { status, output: stdout + stderr };
}

const goTest = (pkg, body) => `package ${pkg}\nimport "testing"\n${body}\n`;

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
      t.Run("group/one", func(t *testing.T) {
        t.Run("check AC-12-5 [a].+|$", func(t *testing.T) { t.Fatal("the intended subtest ran") })
        t.Run("check AC-12-5 aa", func(t *testing.T) { t.Skip("a distinct test with the same AC ID") })
        t.Run("check AX-12-5 [a].+|$", func(t *testing.T) { t.Fatal("an unselected sibling ran") })
      })
    }`),
  }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| red \(assertion\) \| sub\/p_test.go \|$/m);
  assert.match(r.output, /the intended subtest ran/);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \(skipped[^\n]*\| sub\/p_test.go \|$/m);
  assert.doesNotMatch(r.output, /an unselected sibling ran/);
});

test("a Go AC test is cannot-run when go is missing from PATH", () => {
  const bins = tmp("onrails-go-missing-");
  const executable = findCommand("git");
  assert.ok(executable, "git is required to build the fixture");
  symlinkSync(executable, join(bins, basename(executable)));
  const r = run(fixture({ "p.go": "package sample\n" }, {
    "p_test.go": goTest("sample", 'func TestAC_12_6_MissingGo(t *testing.T) {}'),
  }), { PATH: bins });
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-6 \| cannot-run \(go is not on PATH\) \| p_test.go \|$/m);
  assert.match(r.output, /0 green on base/);
});
