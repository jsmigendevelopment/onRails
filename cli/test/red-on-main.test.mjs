// #750: red-on-main.mjs says what each new AC test does on main. Every case builds a small throw-away git repo: main
// has one commit, the head's branch has another, and the script runs from that repo with its own TMPDIR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./child.mjs";
import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pr-review/scripts/red-on-main.mjs", import.meta.url));
// The tests-fail-on-main bullet loads from pr-review's acceptance evidence reference (#2687).
const EVIDENCE = fileURLToPath(new URL("../../.agents/skills/pr-review/references/acceptance-evidence.md", import.meta.url));
const NODE_TEST = `import { test } from "node:test";\nimport assert from "node:assert/strict";\n`;
const sh = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8", env: safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }) });

function put(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

/** A repo: `main` files on main, `head` files on a branch from it, `later` files on main after the branch. */
function fixture({ main = {}, head = {}, later = {} }) {
  const dir = tmp("onrails-red-");
  sh(dir, "init", "-q", "-b", "main");
  put(dir, { "package.json": "{\"type\":\"module\"}\n", ...main });
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "main");
  sh(dir, "switch", "-q", "-c", "feat/9-x");
  put(dir, head);
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "head");
  const sha = sh(dir, "rev-parse", "HEAD").trim();
  sh(dir, "switch", "-q", "main");
  put(dir, later);
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "--allow-empty", "-m", "later");
  return { dir, sha };
}

/** The script on the fixture's head, with a fresh TMPDIR (`scratch`) that must be empty again afterwards. */
function run(f, { args = [], env = {} } = {}) {
  const scratch = tmp("onrails-scratch-");
  const vars = safeEnv({ TMPDIR: scratch, TMP: scratch, TEMP: scratch, ...env });
  const r = spawnSync(process.execPath, [SCRIPT, "--head", f.sha, "--base", "main", ...args], { cwd: f.dir, encoding: "utf8", env: vars });
  return { ...r, scratch, left: readdirSync(scratch), worktrees: sh(f.dir, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")) };
}

const row = (r, id) => r.stdout.split("\n").find((line) => line.startsWith(`| ${id} |`)) ?? `no row for ${id}:\n${r.stdout}${r.stderr}`;

// Main's add() is wrong, the head fixes it and adds a new module with tests for both.
const MAIN = { "src/add.mjs": "export const add = (a, b) => a - b;\n", "test/old.test.mjs": `${NODE_TEST}test("AC-1-1: old", () => assert.ok(true));\n` };
const HEAD = {
  "src/add.mjs": "export const add = (a, b) => a + b;\n",
  "src/foo.mjs": "export const foo = () => 1;\n",
  "test/foo.test.mjs": `import { test } from "node:test";\nimport { foo } from "../src/foo.mjs";\ntest("AC-9-1: foo", () => foo());\n`,
  "test/add.test.mjs": `${NODE_TEST}import { add } from "../src/add.mjs";
test("AC-9-2: WHEN adding THEN it sums", () => assert.equal(add(1, 2), 3));
test("AC-9-3: adding zero keeps the number", () => assert.equal(add(1, 0), 1));
test("AC-9-4: a later module", async () => { await import("../src/nothing.mjs"); });
test("AC-9-5: a wrong call", () => { undefined.nope(); });
test("AC-9-10: sums too", () => assert.equal(add(2, 2), 4));
test("AC-9-14: a message that prints a code", () => assert.equal(add(1, 1), 2, "child said:\\n  code: 'MODULE_NOT_FOUND'"));
const quoted = 'test("AC-9-11: only in a string", () => {})';
`,
  "test/crash.test.mjs": `${NODE_TEST}test("AC-9-12: first", () => process.exit(3));\ntest("AC-9-13: second", () => {});\n`,
  "test/old.test.mjs": `${NODE_TEST}test("AC-1-1: old", () => assert.ok(true));\ntest("AC-9-6: new in an old file", () => assert.equal(1, 2));\n`,
};

test("AC-750-1: WHEN the head adds a test whose imported file is missing on the base THEN the row says cannot-run, names the path, and the script exits 1", () => {
  const r = run(fixture({ main: MAIN, head: HEAD }));
  assert.equal(r.status, 1, r.stderr);
  assert.match(row(r, "AC-9-1"), /^\| AC-9-1 \| cannot-run \(src\/foo\.mjs is missing on main\) \| test\/foo\.test\.mjs \|$/);
  // A test that imports a missing file while it runs, and one that fails with something other than an assertion.
  assert.match(row(r, "AC-9-4"), /cannot-run \(src\/nothing\.mjs is missing on main\)/);
  assert.match(row(r, "AC-9-5"), /cannot-run \(TypeError: /);
  assert.match(r.stdout, /cannot-run\.\n/);
});

test("AC-750-2: WHEN the test fails on an assertion against the base THEN the row says red (assertion)", () => {
  const r = run(fixture({ main: MAIN, head: HEAD }));
  assert.match(row(r, "AC-9-2"), /^\| AC-9-2 \| red \(assertion\) \| test\/add\.test\.mjs \|$/);
  assert.match(row(r, "AC-9-6"), /\| red \(assertion\) \|/, "a new test in a changed file");
  assert.doesNotMatch(r.stdout, /AC-1-1/, "an old test of a changed file isn't a new row");
  assert.doesNotMatch(r.stdout, /AC-9-11/, "an ID inside a string isn't a test");
  assert.match(row(r, "AC-9-14"), /\| red \(assertion\) \|/, "a message that prints a code: line is still an assertion");
  assert.match(row(r, "AC-9-12"), /cannot-run \(no result/, "a run that ended early");
  assert.match(row(r, "AC-9-13"), /cannot-run \(no result/);
  assert.match(r.stdout, /4 red \(assertion\), 1 green on base, 5 cannot-run\./);
});

test("AC-750-3: WHEN the test passes on the base THEN the row says green on base, and the script exits 0 when no row is cannot-run", () => {
  const r = run(fixture({ main: MAIN, head: HEAD }));
  assert.match(row(r, "AC-9-3"), /^\| AC-9-3 \| green on base \| test\/add\.test\.mjs \|$/);
  const clean = {
    "test/add.test.mjs": HEAD["test/add.test.mjs"].split("\n").filter((line) => !/AC-9-4|AC-9-5|AC-9-14/.test(line)).join("\n"),
    "src/add.mjs": HEAD["src/add.mjs"],
  };
  const ok = run(fixture({ main: MAIN, head: clean }));
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /2 red \(assertion\), 1 green on base, 0 cannot-run\./);
  assert.doesNotMatch(ok.stdout, /A cannot-run row/);
  // A head with no new AC test has nothing to run.
  const none = run(fixture({ main: MAIN, head: { "src/add.mjs": "export const add = () => 0;\n" } }));
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /adds no AC test/);
});

// Each run of the probe test writes where it ran, and what the worktree holds, to the file PROBE names.
const PROBE_TEST = `${NODE_TEST}import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
test("AC-9-7: probe", () => {
  const gitdir = readFileSync(".git", "utf8").trim().slice("gitdir: ".length);
  writeFileSync(process.env.PROBE, JSON.stringify({
    cwd: process.cwd(), gitFile: readFileSync(".git", "utf8"), headFile: readFileSync(gitdir + "/HEAD", "utf8").trim(),
    tests: readdirSync("test").sort(), hasSrc: existsSync("src/other.mjs"), hasDoc: existsSync("docs/note.md"),
    hasModules: existsSync("node_modules"), installs: process.env.npm_config_ignore_scripts,
  }));
  assert.equal(1, 2);
});
`;

test("AC-750-4: WHEN the script runs THEN it makes one detached worktree of the base under TMPDIR, copies only the head's test files, and removes it", () => {
  const probe = join(tmp("onrails-probe-"), "probe.json");
  const f = fixture({
    main: { ...MAIN, "test/helper.mjs": "export const x = 1;\n" },
    head: { "test/probe.test.mjs": PROBE_TEST, "test/fakes.mjs": "export const y = 2;\n", "src/other.mjs": "export {};\n", "docs/note.md": "note\n" },
  });
  const r = run(f, { env: { PROBE: probe } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(row(r, "AC-9-7"), /red \(assertion\)/);
  const seen = JSON.parse(readFileSync(probe, "utf8"));
  const where = relative(realpathSync(r.scratch), seen.cwd);
  assert.ok(!where.startsWith("..") && where !== "", `ran in ${seen.cwd}, under ${r.scratch}`);
  assert.ok(relative(realpathSync(f.dir), seen.cwd).startsWith(".."), "never inside the repo folder");
  assert.match(seen.gitFile, /^gitdir: .*\.git\/worktrees\//, "a linked worktree");
  assert.match(seen.headFile, /^[0-9a-f]{40}$/, "detached, on a commit");
  assert.equal(seen.headFile, sh(f.dir, "rev-parse", "main").trim(), "at the base");
  assert.deepEqual(seen.tests, ["fakes.mjs", "helper.mjs", "old.test.mjs", "probe.test.mjs"], "main's files plus the head's test files");
  assert.deepEqual([seen.hasSrc, seen.hasDoc, seen.hasModules], [false, false, false], "no other file of the head, no install");
  assert.equal(seen.installs, "true", "install scripts are off");
  assert.deepEqual(r.left, [], "the worktree's folder is removed");
  assert.equal(r.worktrees.length, 1, "git no longer lists the worktree");
});

test("AC-750-4: WHEN the script fails after it made the worktree THEN the worktree is removed too", () => {
  // The head adds a file where main has since added a folder of the same name, so copying it fails.
  const f = fixture({
    main: MAIN,
    head: { "test/dup.test.mjs": `${NODE_TEST}test("AC-9-8: dup", () => assert.equal(1, 2));\n` },
    later: { "test/dup.test.mjs/inner.txt": "a folder\n" },
  });
  const r = run(f);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /^red-on-main: /);
  assert.deepEqual(r.left, []);
  assert.equal(r.worktrees.length, 1);
  assert.equal(run({ ...f, sha: "nonexistent" }).status, 2, "a head that isn't a commit");
  assert.equal(run(f, { env: { TMPDIR: f.dir, TMP: f.dir, TEMP: f.dir } }).status, 2, "a temp folder inside the repo");
});

test("AC-750-5: WHEN less than 3 GB is free where it would write THEN it exits 2 before copying anything and names the free space", () => {
  const f = fixture({ main: MAIN, head: HEAD });
  const r = run(f, { args: ["--min-free-gb", "100000000"] });
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /only \d+(\.\d)? GB is free in .+; at least 100000000 GB is needed\. Nothing was copied\./);
  assert.deepEqual(r.left, [], "no folder was made");
  assert.equal(r.worktrees.length, 1, "no worktree was made");
  assert.equal(r.stdout, "");
  // The floor can be raised, never lowered below 3 GB.
  const low = run(f, { args: ["--min-free-gb", "1"] });
  assert.equal(low.status, 2);
  assert.match(low.stderr, /must be a number of 3 or more/);
});

test("AC-750-6: WHEN the pr-review skill is read THEN its tests-fail-on-main bullet names the script and says to paste its table", () => {
  const bullet = readFileSync(EVIDENCE, "utf8").split("\n").find((line) => line.includes("**Tests fail on main?**"));
  assert.ok(bullet, "the bullet is there");
  assert.ok(bullet.includes("node .agents/skills/pr-review/scripts/red-on-main.mjs --head <full head sha>"));
  assert.ok(bullet.includes("paste its table into the verdict"));
  assert.ok(bullet.includes("`cannot-run`") && bullet.includes("`green on base`") && bullet.includes("`red (assertion)`"));
});
