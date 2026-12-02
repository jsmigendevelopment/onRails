import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pr-review/scripts/red-on-main.mjs", import.meta.url));
const GO_PATH = "pkg/calculator_test.go";
const GO_REASON = "cannot-run (Go AC tests aren't run yet (#1215))";
const goRow = (id, path = GO_PATH) => `| ${id} | ${GO_REASON} | ${path} |`;
const rows = (run) => run.stdout.split("\n").slice(4).filter((line) => line.startsWith("| "));

function fixture(main, head, { missing } = {}) {
  const dir = tmp("onrails-red-go-");
  const env = safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  const git = (...args) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd: dir, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  const commit = (files, name) => {
    for (const [path, content] of Object.entries(files)) {
      const file = join(dir, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    git("add", "-A");
    if (name === "head" && missing) git("update-index", "--add", "--cacheinfo", `160000,${"f".repeat(40)},${missing}`);
    git("commit", "-qm", name);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  const baseSha = commit({ "package.json": '{"type":"module"}\n', ...main }, "main");
  git("switch", "-qc", "fixture");
  const headSha = commit(head, "head");
  return { dir, baseSha, headSha };
}

function run({ dir, headSha }, args = []) {
  const scratch = tmp("onrails-red-go-scratch-");
  return spawnSync(process.execPath, [...args, SCRIPT, "--head", headSha, "--base", "main"], {
    cwd: dir, encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"],
    env: safeEnv({ TMPDIR: scratch, TMP: scratch, TEMP: scratch }),
  });
}

test("AC-1214-1: a Go test is reported as one cannot-run row", () => {
  const f = fixture({}, { [GO_PATH]: 'package calc\nimport "testing"\nfunc TestAC_1214_1(t *testing.T) {} // AC-1214-1\n' });
  const result = run(f);
  assert.deepEqual(rows(result), [goRow("AC-1214-1")], result.stderr);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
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

test("AC-1214-5: Go discovery starts no Go process", () => {
  const f = fixture({}, { [GO_PATH]: "package calc\n// AC-1214-5\n" });
  // Trap process launches before they happen. The discovery-only run needs only Git.
  const trap = `
    import child from "node:child_process";
    import { writeSync } from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    for (const method of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
      const start = child[method];
      child[method] = (command, ...args) => {
        if (command === "git") return start(command, ...args);
        writeSync(2, "unexpected process: " + command + "\\n");
        throw new Error("unexpected process");
      };
    }
    syncBuiltinESMExports();
  `;
  const trapPath = join(f.dir, "trap.mjs");
  writeFileSync(trapPath, trap);
  const result = run(f, ["--import", pathToFileURL(trapPath).href]);
  assert.equal(result.stderr, "");
  assert.equal(result.status, 1);
  assert.deepEqual(rows(result), [goRow("AC-1214-5")]);
});
