// #1158: show what a Go AC test does on main using local modules with no dependencies.
import assert from "node:assert/strict";
import { accessSync, constants, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findCommand } from "../src/system.mjs";
import { execFileSync, spawnSync } from "./child.mjs";
import { put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { inherits } from "./safe-path-scan.mjs";
import { test } from "node:test";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pr-review/scripts/red-on-main.mjs", import.meta.url));
const SKILL = new URL("../../.agents/skills/pr-review/SKILL.md", import.meta.url);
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
    findCommand("go"),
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

function writeFiles(dir, files) {
  for (const [path, source] of Object.entries(files)) {
    if (typeof source === "string") put(dir, path, source);
    else source(dir);
  }
}

function fixture(main, head) {
  const dir = tmp("onrails-go-repo-");
  git(dir, "init", "-q", "-b", "main");
  writeFiles(dir, { "go.mod": GO_MOD, ...main });
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "main");
  git(dir, "switch", "-qc", "head");
  writeFiles(dir, head);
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
const jsTest = `import { test } from "node:test";\ntest("AC-12-8: JS ran", () => {});\n`;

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
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)), [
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
  assert.match(r.output, /^\| AC-12-6 \| cannot-run \(go is not on PATH\) \| p_test.go \|$/m);
  assert.match(r.output, /0 green on base/);
});

test("AC-1158-3: an alias cannot take the name of a failing Go subtest", () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    alias := t
    alias.Run("AC-12-5", func(t *testing.T) {})
    t.Run("AC-12-5", func(t *testing.T) { t.Fatal("the intended subtest fails") })
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*receiver[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /0 green on base/);
});

test("AC-1158-3: a computed child can collide with a slash literal and blocks every sibling AC", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    t.Run("group", func(t *testing.T) {
      name := "AC-" + "12-5"
      t.Run(name, func(t *testing.T) {})
    })
    t.Run("group/AC-12-5", func(t *testing.T) { t.Fatal("the intended subtest fails") })
    t.Run("AC-12-6", func(t *testing.T) {})
  }
  func TestOther(t *testing.T) {
    t.Run("AC-12-7", func(t *testing.T) {})
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*slash[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-6 \| cannot-run \([^\n]*non-literal[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-7 \| green on base \| p_test.go \|$/m);
});

test("AC-1158-3: an AC title passed to a Go method-value alias gets a cannot-run row", () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    run := t.Run
    run("AC-12-5", func(t *testing.T) { t.Fatal("aliased callback") })
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*receiver[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /0 green on base, 1 cannot-run/);
});

test("AC-1158-3: an uncovered Go AC literal is reported even when another row has the same ID", () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `var title = "AC-12-5: unknown path"
  func TestParent(t *testing.T) {
    t.Run("AC-12-5", func(t *testing.T) {})
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*no provable test name[^\n]*\| p_test.go \|$/m);
  assert.equal(r.output.match(/^\| AC-12-5 \|/gm)?.length, 2, r.output);
});

test("AC-1158-3: a slash literal alone blocks otherwise literal Go sibling ACs", () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    t.Run("group/one", func(t *testing.T) {})
    t.Run("AC-12-5", func(t *testing.T) {})
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*slash[^\n]*\| p_test.go \|$/m);
});

test("AC-1158-3: a bare Run call with a computed name blocks otherwise literal Go sibling ACs", () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func Run(name string, body func(*testing.T)) {}
  func TestParent(t *testing.T) {
    name := "dynamic"
    Run(name, func(t *testing.T) {})
    t.Run("AC-12-5", func(t *testing.T) {})
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*non-literal[^\n]*\| p_test.go \|$/m);
});

test("AC-1158-3: a repeated literal Go subtest name is ambiguous", () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    t.Run("AC-12-5", func(t *testing.T) {})
    t.Run("AC-12-5", func(t *testing.T) { t.Fatal("duplicate") })
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*duplicate[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /0 green on base/);
});

test("AC-1158-3: an AC inside a named Go callback is reported", () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    t.Run("group", group)
    t.Run("AC-12-6", func(t *testing.T) {})
  }
  func group(t *testing.T) {
    t.Run("AC-12-5", func(t *testing.T) { t.Fatal("named callback") })
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*callback[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-6 \| cannot-run \([^\n]*callback[^\n]*\| p_test.go \|$/m);
});

test("AC-1158-3: Go subtest names built from expressions are reported", () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    t.Run("AC-12-5" + " extra", func(t *testing.T) {})
    name := "AC-12-6"
    t.Run(name, func(t *testing.T) {})
  }`) }));
  assert.equal(r.status, 1, r.output);
  for (const id of ["AC-12-5", "AC-12-6"]) {
    assert.match(r.output, new RegExp(`^\\| ${id} \\| cannot-run \\(.*non-literal.*\\| p_test.go \\|$`, "m"));
  }
});

test("AC-1158-3: a Go AC inside an unrecognized inline callback is reported", () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    func(t *testing.T) {
      t.Run("AC-12-5", func(t *testing.T) {})
    }(t)
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*directly[^\n]*\| p_test.go \|$/m);
});

test("AC-1158-5: a Go overlay blocked by a base symlink leaves the JS result intact", unixOnly, () => {
  const r = run(fixture({ link: (dir) => symlinkSync("elsewhere", join(dir, "link")) }, {
    link: (dir) => {
      rmSync(join(dir, "link"));
      put(dir, "link/sample_test.go", goTest("sample", "func TestAC_12_7_Overlay(t *testing.T) {}"));
    },
    "sample.test.mjs": jsTest,
  }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-7 \| cannot-run \([^\n]*symlink[^\n]*\| link\/sample_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-8 \| green on base \| sample.test.mjs \|$/m);
});

test("AC-1158-5: a Go overlay that changes a base file into a directory leaves the JS result intact", () => {
  const r = run(fixture({ "test/link": "a file on main" }, {
    "test/link": (dir) => {
      rmSync(join(dir, "test", "link"));
      put(dir, "test/link/sample_test.go", goTest("sample", "func TestAC_12_7_Overlay(t *testing.T) {}"));
    },
    "sample.test.mjs": jsTest,
  }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-7 \| cannot-run \([^\n]*type change[^\n]*\| test\/link\/sample_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-8 \| green on base \| sample.test.mjs \|$/m);
});

test("AC-1158-5: JS still receives a _test.go fixture alongside a refused Go overlay", () => {
  const r = run(fixture({ "test/link": "a file on main" }, {
    "test/link": (dir) => {
      rmSync(join(dir, "test", "link"));
      put(dir, "test/link/sample_test.go", goTest("sample", "func TestAC_12_7_Overlay(t *testing.T) {}"));
    },
    "test/data_test.go": "package fixture\n",
    "test/fixture.test.mjs": `import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
test("AC-12-8: JS can read a Go fixture", () => {
  assert.equal(readFileSync(new URL("./data_test.go", import.meta.url), "utf8"), "package fixture\\n");
});`,
  }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-7 \| cannot-run \([^\n]*type change[^\n]*\| test\/link\/sample_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-8 \| green on base \| test\/fixture.test.mjs \|$/m);
});

test("AC-1158-5: replacing a base symlink with a Go test file is reported", unixOnly, () => {
  const r = run(fixture({ "sample_test.go": (dir) => symlinkSync("elsewhere", join(dir, "sample_test.go")) }, {
    "sample_test.go": (dir) => {
      rmSync(join(dir, "sample_test.go"));
      put(dir, "sample_test.go", goTest("sample", "func TestAC_12_7_Overlay(t *testing.T) {}"));
    },
    "sample.test.mjs": jsTest,
  }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-7 \| cannot-run \([^\n]*symlink[^\n]*\| sample_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-8 \| green on base \| sample.test.mjs \|$/m);
});

test("AC-1158-5: every Go AC check starts with the base value.txt", GO_REQUIRED, () => {
  const r = run(fixture({ "value.txt": "1", ".gitignore": "leftover.txt\n" }, { "p_test.go": `package sample
import ("testing"; "os")
func TestAC_12_5_Write(t *testing.T) {
  if err := os.WriteFile("value.txt", []byte("2"), 0600); err != nil { t.Fatal(err) }
  if err := os.WriteFile("leftover.txt", nil, 0600); err != nil { t.Fatal(err) }
}
func TestAC_12_6_Read(t *testing.T) {
  value, err := os.ReadFile("value.txt")
  if err != nil { t.Fatal(err) }
  if _, err := os.Stat("leftover.txt"); !os.IsNotExist(err) { t.Fatalf("ignored file survived: %v", err) }
  if string(value) != "2" { t.Fatalf("want 2, got %s", value) }
}
` }));
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /^\| AC-12-5 \| green on base \| p_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-6 \| red \(assertion\) \| p_test.go \|$/m);
  assert.match(r.output, /want 2, got 1/);
});

test("AC-1158-5: a Go check cannot inherit another check's home or temp marker", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": `package sample
import ("testing"; "os"; "path/filepath")
var folders = []string{"HOME", "TMPDIR", "GOCACHE", "GOTMPDIR"}
func TestAC_12_5_Write(t *testing.T) {
  for _, folder := range folders {
    if err := os.WriteFile(filepath.Join(os.Getenv(folder), "marker"), nil, 0600); err != nil { t.Fatal(err) }
  }
}
func TestAC_12_6_Read(t *testing.T) {
  for _, folder := range folders {
    if _, err := os.Stat(filepath.Join(os.Getenv(folder), "marker")); os.IsNotExist(err) {
      t.Errorf("%s marker is absent", folder)
    }
  }
}
` }));
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /^\| AC-12-5 \| green on base \| p_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-6 \| red \(assertion\) \| p_test.go \|$/m);
  for (const folder of ["HOME", "TMPDIR", "GOCACHE", "GOTMPDIR"]) assert.match(r.output, new RegExp(`\\b${folder} marker is absent`));
});

test("AC-1158-5: Git paths that cannot round-trip as UTF-8 are explicit errors", unixOnly, () => {
  const dir = fixture({}, { "p.go": "package sample\n" });
  const path = Buffer.concat([Buffer.from(`${dir}/bad-`), Buffer.from([0xff]), Buffer.from("_test.go")]);
  writeFileSync(path, goTest("sample", "func TestAC_12_7_BadPath(t *testing.T) {}"));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "invalid UTF-8");
  const r = run(dir);
  assert.equal(r.status, 2, r.output);
  assert.match(r.output, /Git path is not valid UTF-8.*bad-/);
});

test("AC-1158-5: unrelated invalid UTF-8 Git paths do not stop JS checks", unixOnly, () => {
  const dir = fixture({}, { "sample.test.mjs": jsTest, "docs/keep.txt": "documentation\n" });
  const path = Buffer.concat([Buffer.from(`${dir}/docs/raw-`), Buffer.from([0xff]), Buffer.from(".txt")]);
  writeFileSync(path, "unrelated documentation\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "unrelated invalid UTF-8");
  const r = run(dir);
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /^\| AC-12-8 \| green on base \| sample.test.mjs \|$/m);
});

test("AC-1158-5: the review skill describes one base worktree per language", () => {
  const instructions = readFileSync(SKILL, "utf8").split("\n").find((line) => line.includes("**Tests fail on main?**"));
  assert.match(instructions, /one detached worktree of main per language/);
});
