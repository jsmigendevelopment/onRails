import { test } from "node:test";
import assert from "node:assert/strict";
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pr-review/scripts/red-on-main.mjs", import.meta.url));
const GO_PATH = "pkg/calculator_test.go";
const GO_REASON = "cannot-run (Go AC tests aren't run yet (#1215))";
const goRow = (id, path = GO_PATH) => `| ${id} | ${GO_REASON} | ${path} |`;
const rows = (run) => run.stdout.split("\n").slice(4).filter((line) => line.startsWith("| "));

function fixture(main, head, { missing, rawPath } = {}) {
  const dir = tmp("onrails-red-go-");
  const env = safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  const runGit = (args, stdin = "ignore") => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd: dir, env, encoding: "utf8", stdio: [stdin, "pipe", "pipe"],
  }).trim();
  const git = (...args) => runGit(args);
  const commit = (files, name) => {
    for (const [path, content] of Object.entries(files)) {
      const file = join(dir, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    git("add", "-A");
    if (name === "head" && missing) git("update-index", "--add", "--cacheinfo", `160000,${"f".repeat(40)},${missing}`);
    if (name === "head" && rawPath) {
      const input = join(dir, ".git", "raw-path-fixture");
      writeFileSync(input, rawPath.source);
      const oid = git("hash-object", "-w", input);
      const entry = Buffer.concat([Buffer.from("100644 " + oid + "\t"), rawPath.path, Buffer.of(0)]);
      writeFileSync(input, entry);
      const fd = openSync(input, "r");
      try {
        runGit(["update-index", "-z", "--index-info"], fd);
      } finally {
        closeSync(fd);
      }
    }
    git("commit", "-qm", name);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  const baseSha = commit({ "package.json": '{"type":"module"}\n', ...main }, "main");
  git("switch", "-qc", "fixture");
  const headSha = commit(head, "head");
  return { dir, baseSha, headSha };
}

function run({ dir, headSha }, args = [], timeout = 30_000) {
  const scratch = tmp("onrails-red-go-scratch-");
  return spawnSync(process.execPath, [...args, SCRIPT, "--head", headSha, "--base", "main"], {
    cwd: dir, encoding: "utf8", timeout, killSignal: "SIGKILL", stdio: ["ignore", "pipe", "pipe"],
    env: safeEnv({ TMPDIR: scratch, TMP: scratch, TEMP: scratch }),
  });
}

function runWithGitHook(f, params, timeout) {
  const hook = new URL("./fixtures/red-on-main-go-trap-spawn.mjs", import.meta.url);
  hook.search = new URLSearchParams(params).toString();
  return run(f, ["--import", hook.href], timeout);
}

function runWithGitBuffer(f, maxBuffer) {
  return runWithGitHook(f, { maxBuffer });
}

test("AC-1214-1: a Go test is reported as one cannot-run row", () => {
  const f = fixture({}, { [GO_PATH]: 'package calc\nimport "testing"\nfunc TestAC_1214_1(t *testing.T) {} // AC-1214-1\n' });
  const result = run(f);
  assert.deepEqual(rows(result), [goRow("AC-1214-1")], result.stderr);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
});

test("AC-1214-1: Go discovery reads parenthesized subtest names", () => {
  const source = `package calc
import "testing"
func TestSomething(t *testing.T) {
  t.Run(("AC-1214-1"), func(t *testing.T) {})
  t.Run(((/* name */ "AC-1214-2")), func(t *testing.T) {})
  t.Run(("AC-1214-3" + " suffix"), func(t *testing.T) {})
}
`;
  const result = run(fixture({}, { [GO_PATH]: source }));
  assert.equal(result.status, 1, result.error?.message ?? result.stdout + result.stderr);
  assert.deepEqual(rows(result), [goRow("AC-1214-1"), goRow("AC-1214-2")], result.stdout + result.stderr);
});

test("AC-1214-1: Go discovery reads function names and decoded subtest names", () => {
  const source = [
    "package calc",
    'import "testing"',
    "func TestAC_1214_6(t *testing.T) {",
    '  t.Run("case\\nAC-1214-7", func(t *testing.T) {})',
    '  t.Run("case\\x0a\\101\\u0043\\U0000002d1214-8", func(t *testing.T) {})',
    "  t.Run(`AC-12\r14-9`, func(t *testing.T) {})",
    "}",
    "",
  ].join("\n");
  const result = run(fixture({}, { [GO_PATH]: source }));
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(rows(result), [
    goRow("AC-1214-6"), goRow("AC-1214-7"), goRow("AC-1214-8"), goRow("AC-1214-9"),
  ], result.stdout + result.stderr);
});

test("AC-1214-1: Go discovery keeps non-UTF-8 and replacement-character paths distinct", () => {
  const utf8Path = "pkg/�_test.go";
  const rawPath = {
    path: Buffer.concat([Buffer.from("pkg/"), Buffer.of(0xff), Buffer.from("_test.go")]),
    source: "package calc\n// AC-1214-7\n",
  };
  const result = run(fixture({}, { [utf8Path]: "package calc\n// AC-1214-8\n" }, { rawPath }));
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(rows(result), [
    goRow("AC-1214-8", utf8Path),
    goRow("AC-1214-7", "pkg/\\xFF_test.go"),
  ], result.stdout + result.stderr);
});

const JS_PATH = "test/calc.test.mjs";
const JS = {
  "test/value.txt": "1",
  [JS_PATH]: `import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("AC-9-1 passes with its fixture", () => assert.equal(readFileSync("test/value.txt", "utf8"), "1"));
test("AC-9-2 fails on the base", () => assert.equal(1, 2));
`,
};
const JS_ROWS = [
  `| AC-9-1 | green on base | ${JS_PATH} |`,
  `| AC-9-2 | red (assertion) | ${JS_PATH} |`,
];

test("AC-1214-2: the JavaScript-only report equals main's output byte for byte", () => {
  const f = fixture({}, JS);
  const result = run(f);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  // Main's report, with the fixture's commit hashes filled in.
  assert.equal(result.stdout, [
    `Head ${f.headSha.slice(0, 12)} against main ${f.baseSha.slice(0, 12)}: 2 new AC tests, run in one detached worktree of the base.`,
    "", "| AC | On main | Test file |", "| --- | --- | --- |",
    ...JS_ROWS,
    "", "1 red (assertion), 1 green on base, 0 cannot-run.", "", "Notes:",
    `- ${JS_PATH}: a new file, so main has no version of it; the head's copy ran against main.`,
    "",
  ].join("\n"));
});

test("AC-1214-2: a large non-Go diff stays out of the raw Go diff", () => {
  const nonGo = Object.fromEntries(Array.from({ length: 128 }, (_, i) => [`src/${i}`, "data\n"]));
  const f = fixture({}, { ...nonGo, ...JS, [GO_PATH]: "package calc\n// AC-1214-2\n" });
  const result = runWithGitBuffer(f, 4096);
  assert.equal(result.status, 1, result.error?.message ?? result.stdout + result.stderr);
  assert.deepEqual(rows(result), [...JS_ROWS, goRow("AC-1214-2")], result.stdout + result.stderr);
});

test("Go discovery rejects raw diff records missing a NUL delimiter", () => {
  const f = fixture({}, { [GO_PATH]: "package calc\n// AC-1214-1\n" });
  for (const delimiter of ["header", "path"]) {
    const result = runWithGitHook(f, { delimiter }, 5_000);
    assert.ifError(result.error);
    assert.equal(result.status, 2, delimiter);
    assert.equal(result.stdout, "", delimiter);
    assert.match(result.stderr, /^red-on-main: git diff: malformed raw Go test record\n$/, delimiter);
  }
});

test("AC-1214-3: mixed changes keep the JavaScript rows and discover Go IDs", () => {
  const go = `package calc
import "testing"
func TestSomething(t *testing.T) {
  t.Run("numbers AC-1214-31", func(t *testing.T) {})
  t.Run(\`AC-1214-32 raw\`, func(t *testing.T) {})
  /* acceptance AC-1214-33 */
  _ = "// AC-1214-34 is just a string"
}
`;
  const goFixture = "test/source_test.go";
  const f = fixture({ [GO_PATH]: "package calc\n" }, {
    ...JS,
    [GO_PATH]: go,
    "pkg/calculator.go": "package calc\n// AC-1214-35\n",
    [goFixture]: "package calc\n",
    [JS_PATH]: JS[JS_PATH] + `test("AC-9-3 reads a source fixture", () => assert.equal(readFileSync("${goFixture}", "utf8"), "package calc\\n"));\n`,
  });
  const result = run(f);
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(rows(result), [
    ...JS_ROWS, `| AC-9-3 | green on base | ${JS_PATH} |`,
    goRow("AC-1214-31"), goRow("AC-1214-32"), goRow("AC-1214-33"),
  ]);
});

test("AC-1214-4: oversized, invalid and unreadable Go files each get one row beside the JavaScript rows", () => {
  const missing = "test/missing_test.go";
  const f = fixture({}, {
    ...JS,
    "test/large_test.go": `package calc\n// AC-1214-41 ${"x".repeat(1024 * 1024)}\n`,
    "pkg/broken_test.go": "package calc\nfunc TestAC_1214_42(t *testing.T) {\n",
    "pkg/invalid_test.go": Buffer.from([0xff]),
    "pkg/token_test.go": "package calc\nfunc TestAC_1214_43(t *testing.T) { @ }\n",
  }, { missing });
  const result = run(f);
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(rows(result), [
    ...JS_ROWS,
    "| — | cannot-run (could not parse Go test file) | pkg/broken_test.go |",
    "| — | cannot-run (Go test file is not valid UTF-8) | pkg/invalid_test.go |",
    "| — | cannot-run (could not parse Go test file) | pkg/token_test.go |",
    "| — | cannot-run (Go test file is too large (limit 1 MiB)) | test/large_test.go |",
    "| — | cannot-run (could not read Go test file) | test/missing_test.go |",
  ]);
});

test("AC-1214-3: JavaScript reads the head's oversized Go-named fixture", () => {
  const path = "test/source_test.go";
  const source = "package calc\n";
  const f = fixture({ [path]: source }, {
    [path]: `${source}// ${"x".repeat(1024 * 1024)}\n`,
    [JS_PATH]: `import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("AC-9-3 reads the Go-named fixture", () => assert.equal(readFileSync("${path}").length, 13));
`,
  });
  const result = run(f);
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(rows(result), [
    `| AC-9-3 | red (assertion) | ${JS_PATH} |`,
    `| — | cannot-run (Go test file is too large (limit 1 MiB)) | ${path} |`,
  ], result.stdout + result.stderr);
});

test("AC-1214-4: a Go fixture over the Git read limit leaves independent JavaScript rows", () => {
  const path = "test/over-buffer_test.go";
  const f = fixture({}, { ...JS, [path]: `package calc\n// ${"x".repeat(1024 * 1024)}\n` });
  const result = runWithGitBuffer(f, 4096);
  assert.equal(result.status, 1, result.error?.message ?? result.stdout + result.stderr);
  assert.deepEqual(rows(result), [
    ...JS_ROWS,
    `| — | cannot-run (Go test file is too large (limit 1 MiB)) | ${path} |`,
  ], result.stdout + result.stderr);
});

test("AC-1214-5: Go discovery starts no Go process", () => {
  const f = fixture({}, { [GO_PATH]: "package calc\n// AC-1214-5\n" });
  // Trap process launches before they happen. The discovery-only run needs only Git.
  const trap = new URL("./fixtures/red-on-main-go-trap-noexec.mjs", import.meta.url);
  const result = run(f, ["--import", trap.href]);
  assert.equal(result.stderr, "");
  assert.equal(result.status, 1);
  assert.deepEqual(rows(result), [goRow("AC-1214-5")]);
});

test("pr-review explains the Go cannot-run reason in its red-on-main instructions", () => {
  const skill = readFileSync(new URL("../../.agents/skills/pr-review/SKILL.md", import.meta.url), "utf8");
  const bullet = skill.split("\n").find((line) => line.includes("**Tests fail on main?**"));
  assert.ok(bullet?.includes("Go AC tests aren't run yet (#1215)"));
});
