import assert from "node:assert/strict";
import { readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { put, unixOnly } from "./helpers.mjs";
import { fixture, git, goTest, GO_REQUIRED, jsTest, run, SKILL } from "./red-on-main-go-fixture.mjs";
import { test } from "node:test";
test("AC-1158-3: a Go AC inside an unrecognized inline callback is reported", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    func(t *testing.T) {
      t.Run("AC-12-5", func(t *testing.T) {})
    }(t)
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*directly[^\n]*\| p_test.go \|$/m);
});

test("AC-1158-5: a Go overlay blocked by a base symlink leaves the JS result intact", { ...unixOnly, skip: unixOnly.skip || GO_REQUIRED.skip }, () => {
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

test("AC-1158-5: a Go overlay that changes a base file into a directory leaves the JS result intact", GO_REQUIRED, () => {
  const r = run(fixture({ "src/link": "a file on main" }, {
    "src/link": (dir) => {
      rmSync(join(dir, "src", "link"));
      put(dir, "src/link/sample_test.go", goTest("sample", "func TestAC_12_7_Overlay(t *testing.T) {}"));
    },
    "sample.test.mjs": jsTest,
  }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-7 \| cannot-run \([^\n]*type change[^\n]*\| src\/link\/sample_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-8 \| green on base \| sample.test.mjs \|$/m);
});

test("AC-1158-5: a Go blob over Git's read buffer leaves the JS result intact", () => {
  const path = "src/large_test.go";
  const r = run(fixture({}, {
    [path]: (dir) => {
      put(dir, path, "package sample\n");
      truncateSync(join(dir, path), 257 * 1024 * 1024);
    },
    "sample.test.mjs": jsTest,
  }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| Go \| cannot-run \(git cat-file:[^\n]*ENOBUFS[^\n]*\) \| src\/large_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-8 \| green on base \| sample.test.mjs \|$/m);
});

test("AC-1158-5: the aggregate Go blob limit leaves the JS rows intact", GO_REQUIRED, () => {
  const source = (letter) => `package sample\n// ${letter.repeat(1024)}\n`;
  const js = { "sample.test.mjs": jsTest };
  const control = run(fixture({}, js));
  const r = run(fixture({ "src/a_test.go": source("a") }, {
    "src/a_test.go": source("b"),
    "src/b_test.go": source("c"),
    ...js,
  }), {}, { goBlobBytes: 2500 });
  assert.equal(control.status, 0, control.output);
  assert.equal(r.status, 1, r.output);
  const rows = (run, id) => run.output.split("\n").filter((line) => line.startsWith(`| ${id} |`));
  assert.equal(rows(r, "Go").length, 1, r.output);
  assert.match(rows(r, "Go")[0], /cannot-run .*2500-byte.*total.*\| src\/b_test.go \|$/);
  assert.deepEqual(rows(r, "AC-12-8"), rows(control, "AC-12-8"));
});

test("AC-1158-5: JS still receives a _test.go fixture alongside a refused Go overlay", GO_REQUIRED, () => {
  const r = run(fixture({ "src/link": "a file on main" }, {
    "src/link": (dir) => {
      rmSync(join(dir, "src", "link"));
      put(dir, "src/link/sample_test.go", goTest("sample", "func TestAC_12_7_Overlay(t *testing.T) {}"));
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
  assert.match(r.output, /^\| AC-12-7 \| cannot-run \([^\n]*type change[^\n]*\| src\/link\/sample_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-8 \| green on base \| test\/fixture.test.mjs \|$/m);
});

test("AC-1158-5: replacing a base symlink with a Go test file is reported", { ...unixOnly, skip: unixOnly.skip || GO_REQUIRED.skip }, () => {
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

test("AC-1158-5: a Go check's local Git config stays in its own repository", GO_REQUIRED, () => {
  const dir = fixture({}, { "p_test.go": `package sample
import ("testing"; "os/exec")
func TestAC_12_5_Write(t *testing.T) {
  if out, err := exec.Command("git", "config", "--local", "onrails.marker", "present").CombinedOutput(); err != nil {
    t.Fatalf("writing marker: %v: %s", err, out)
  }
}
func TestAC_12_6_Read(t *testing.T) {
  out, err := exec.Command("git", "config", "--local", "--get", "onrails.marker").CombinedOutput()
  if exit, ok := err.(*exec.ExitError); ok && exit.ExitCode() == 1 && len(out) == 0 {
    t.Fatal("local Git marker is absent")
  }
  if err != nil || string(out) != "present\\n" { t.Fatalf("reading marker: %v: %s", err, out) }
}
` });
  const r = run(dir);
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /^\| AC-12-5 \| green on base \| p_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-6 \| red \(assertion\) \| p_test.go \|$/m);
  assert.match(r.output, /local Git marker is absent/);
  assert.doesNotMatch(git(dir, "config", "--local", "--list"), /^onrails\.marker=/m);
});

test("AC-1158-5: an isolated Go check can read the base commit's parent", GO_REQUIRED, () => {
  const dir = fixture({}, { "p_test.go": `package sample
import ("testing"; "os/exec")
func TestAC_12_7_History(t *testing.T) {
  if out, err := exec.Command("git", "rev-parse", "HEAD^").CombinedOutput(); err != nil {
    t.Fatalf("reading the base parent: %v: %s", err, out)
  }
}
` });
  git(dir, "switch", "-q", "main");
  git(dir, "commit", "-qm", "advance base", "--allow-empty");
  const r = run(dir);
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /^\| AC-12-7 \| green on base \| p_test.go \|$/m);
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
  assert.equal(r.status, 1, r.output);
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

test("AC-1158-5: the review skill describes the isolated base repositories for Go", () => {
  const instructions = readFileSync(SKILL, "utf8").split("\n").find((line) => line.includes("**Tests fail on main?**"));
  assert.match(instructions, /one detached worktree of main per language/);
  assert.match(instructions, /Each Go check gets a disposable copy of the base repository with fresh Git metadata/);
});

test("AC-1158-5: mixed JS keeps main's refusal when its own Go fixture path conflicts", GO_REQUIRED, () => {
  const r = run(fixture({ "test/link": "a file on main" }, {
    "test/link": (dir) => {
      rmSync(join(dir, "test", "link"));
      put(dir, "test/link/sample_test.go", goTest("sample", "func TestAC_12_7_Overlay(t *testing.T) {}"));
    },
    "test/sample.test.mjs": jsTest,
  }));
  assert.equal(r.status, 2, r.output);
  assert.match(r.output, /ENOTDIR|could not copy test\/link\/sample_test.go/);
});

test("AC-1158-5: a Go file excluded by its build tag cannot match another test", GO_REQUIRED, () => {
  const r = run(fixture({
    "p.go": "package sample\n",
    "base_test.go": goTest("sample", "func TestAC_12_7_Name(t *testing.T) {}"),
  }, {
    "future_test.go": "//go:build onrails_no_such_tag\n\n" + goTest("sample", 'func TestAC_12_7_Name(t *testing.T) { t.Fatal("excluded head") }'),
  }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /\| AC-12-7 \| cannot-run \(Go excluded this test file/);
});

test("AC-1158-5: a same-named internal base test cannot impersonate an external head test", GO_REQUIRED, () => {
  const r = run(fixture({
    "p.go": "package sample\n",
    "base_test.go": goTest("sample", "func TestAC_12_7_Name(t *testing.T) {}"),
  }, {
    "future_test.go": goTest("sample_test", 'func TestAC_12_7_Name(t *testing.T) { t.Fatal("external head") }'),
  }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /\| AC-12-7 \| cannot-run \(duplicate Go test name across packages/);
});
