// #750 round 1: the edges of red-on-main.mjs. Nested subtests, describe titles, todo, a temp HOME, a base that holds a
// symlink, bad TMPDIR values and signals. Same throw-away repos as red-on-main.test.mjs: main has one commit, the head's
// branch has another, and the script runs from that repo with its own TMPDIR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { execFileSync, spawn, spawnSync } from "./child.mjs";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pr-review/scripts/red-on-main.mjs", import.meta.url));
const SKILL = fileURLToPath(new URL("../../.agents/skills/pr-review/SKILL.md", import.meta.url));
const NODE_TEST = `import { test } from "node:test";\nimport assert from "node:assert/strict";\n`;
const MAIN = { "src/add.mjs": "export const add = (a, b) => a - b;\n", "test/old.test.mjs": `${NODE_TEST}test("AC-1-1: old", () => assert.ok(true));\n` };
const sh = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8", env: safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }) });

function put(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

/** A repo with `main` files on main and `head` files on a branch from it; the repo is left on main. */
function fixture({ main = MAIN, head = {} }) {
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
  return { dir, sha };
}

const worktrees = (f) => sh(f.dir, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree "));
const argv = (f, args = []) => [SCRIPT, "--head", f.sha, "--base", "main", ...args];

/** The env for the script: TMPDIR as given (`undefined` leaves it out), TMP and TEMP in `scratch`, then `extra`. */
function envFor(scratch, tempDir, extra = {}) {
  const vars = safeEnv({ TMP: scratch, TEMP: scratch, ...extra });
  if (tempDir === undefined) delete vars.TMPDIR;
  else vars.TMPDIR = tempDir;
  return vars;
}

/** The script on the fixture's head, with a fresh TMPDIR (`scratch`) that must be empty again afterwards. */
function run(f, options = {}) {
  const { args = [], env = {} } = options;
  const scratch = tmp("onrails-scratch-");
  const tempDir = "tempDir" in options ? options.tempDir : scratch;
  const r = spawnSync(process.execPath, argv(f, args), { cwd: f.dir, encoding: "utf8", env: envFor(scratch, tempDir, env) });
  return { ...r, scratch, left: readdirSync(scratch), worktrees: worktrees(f) };
}

const row = (r, id) => r.stdout.split("\n").find((line) => line.startsWith(`| ${id} |`)) ?? `no row for ${id}:\n${r.stdout}${r.stderr}`;
const mine = (dir) => readdirSync(dir).filter((name) => name.startsWith("red-on-main-"));

test("AC-750-2: WHEN a test's own subtest fails by assertion THEN the parent row says red (assertion), even beside a subtest that fails otherwise", () => {
  const head = {
    "test/nest.test.mjs": `${NODE_TEST}
test("AC-9-1: parent", async (t) => {
  await t.test("fine", () => {});
  await t.test("odd", () => { undefined.nope(); });
  await t.test("wrong", () => assert.equal(1, 2));
});
test("AC-9-2: parent whose only failing child is not an assertion", async (t) => {
  await t.test("odd", () => { undefined.nope(); });
});
test("AC-9-3: parent whose children all pass", async (t) => {
  await t.test("fine", () => {});
});
test("AC-9-4: deeper", async (t) => {
  await t.test("middle", async (u) => { await u.test("inner", () => assert.equal(1, 2)); });
});
`,
  };
  const r = run(fixture({ head }));
  assert.match(row(r, "AC-9-1"), /^\| AC-9-1 \| red \(assertion\) \| test\/nest\.test\.mjs \|$/);
  assert.match(row(r, "AC-9-2"), /^\| AC-9-2 \| cannot-run \(TypeError: /);
  assert.match(row(r, "AC-9-3"), /^\| AC-9-3 \| green on base \|/);
  assert.match(row(r, "AC-9-4"), /^\| AC-9-4 \| red \(assertion\) \|/);
});

test("AC-750-2: WHEN an AC title is on describe(...) THEN its tests are found and the suite row says what they did", () => {
  const head = {
    "test/suite.test.mjs": `import { describe, it } from "node:test";
import assert from "node:assert/strict";
describe("AC-9-5: a suite", () => { it("inner", () => assert.equal(1, 2)); });
describe("AC-9-6: a passing suite", () => { it("inner", () => {}); });
`,
  };
  const r = run(fixture({ head }));
  assert.match(row(r, "AC-9-5"), /^\| AC-9-5 \| red \(assertion\) \| test\/suite\.test\.mjs \|$/);
  assert.match(row(r, "AC-9-6"), /^\| AC-9-6 \| green on base \|/);
});

test("AC-750-1: WHEN a test is todo THEN the row says cannot-run (todo), apart from a skipped test", () => {
  const head = {
    "test/later.test.mjs": `${NODE_TEST}
test("AC-9-7: todo", { todo: true }, () => assert.equal(1, 2));
test("AC-9-8: skipped", { skip: true }, () => {});
`,
  };
  const r = run(fixture({ head }));
  assert.match(row(r, "AC-9-7"), /^\| AC-9-7 \| cannot-run \(todo\) \|/);
  assert.match(row(r, "AC-9-8"), /^\| AC-9-8 \| cannot-run \(the test is skipped\) \|/);
});

test("AC-750-1: WHEN a package is missing THEN the reason says so once, without repeating itself", () => {
  const head = { "test/pkg.test.mjs": `import "no-such-package-for-red-on-main";\n${NODE_TEST}test("AC-9-9: needs a package", () => {});\n` };
  const r = run(fixture({ head }));
  assert.match(row(r, "AC-9-9"), /^\| AC-9-9 \| cannot-run \(package no-such-package-for-red-on-main is missing on main\) \|/);
  assert.doesNotMatch(r.stdout, /is not installed/);
});

test("AC-750-4: WHEN the head's tests run THEN HOME is a folder inside the temp folder, not the reviewer's", () => {
  const probe = join(tmp("onrails-probe-"), "probe.json");
  const realHome = tmp("onrails-home-");
  const head = { "test/home.test.mjs": `${NODE_TEST}import { writeFileSync } from "node:fs";
test("AC-9-10: home", () => {
  writeFileSync(process.env.PROBE, JSON.stringify({ home: process.env.HOME, profile: process.env.USERPROFILE }));
  assert.equal(1, 2);
});
` };
  const r = run(fixture({ head }), { env: { PROBE: probe, HOME: realHome } });
  assert.match(row(r, "AC-9-10"), /red \(assertion\)/);
  const seen = JSON.parse(readFileSync(probe, "utf8"));
  for (const home of [seen.home, seen.profile]) {
    assert.notEqual(home, realHome);
    assert.ok(!relative(realpathSync(r.scratch), home).startsWith(".."), `${home} is under ${r.scratch}`);
  }
  assert.deepEqual(r.left, [], "it goes with the worktree");
});

test("AC-750-4: WHEN the base holds a symlink where the head's test file goes THEN it exits 2, copies nothing through it and leaves nothing", unixOnly, () => {
  const f = fixture({ head: { "test/link/x.test.mjs": `${NODE_TEST}test("AC-9-11: through a link", () => assert.equal(1, 2));\n` } });
  // Main later swaps the folder for a link that points outside the worktree.
  const outside = tmp("onrails-outside-");
  symlinkSync(outside, join(f.dir, "test", "link"));
  sh(f.dir, "add", "-A");
  sh(f.dir, "commit", "-q", "-m", "link");
  const r = run(f);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /^red-on-main: test\/link\/x\.test\.mjs goes through a symlink/);
  assert.deepEqual(readdirSync(outside), [], "nothing was written through the link");
  assert.deepEqual(r.left, []);
  assert.equal(r.worktrees.length, 1);
});

test("AC-750-4: WHEN TMPDIR is unset, empty or not an existing folder THEN it exits 2 with one plain line and makes nothing", unixOnly, () => {
  const f = fixture({ head: { "test/t.test.mjs": `${NODE_TEST}test("AC-9-12: t", () => assert.equal(1, 2));\n` } });
  const before = mine("/tmp");
  const gone = join(tmp("onrails-gone-"), "nope");
  const file = join(tmp("onrails-file-"), "a-file");
  writeFileSync(file, "x");
  for (const [label, tempDir, said] of [["unset", undefined, /TMPDIR is not set or is empty/], ["empty", "", /TMPDIR is not set or is empty/], ["missing", gone, /TMPDIR is .*nope, which is not a folder that exists/], ["a file", file, /not a folder that exists/]]) {
    const r = run(f, { tempDir });
    assert.equal(r.status, 2, `${label}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, said, label);
    assert.equal(r.stderr.trim().split("\n").length, 1, `${label}: one line, no stack trace: ${r.stderr}`);
    assert.equal(r.stdout, "", label);
    assert.deepEqual(r.left, [], label);
    assert.equal(r.worktrees.length, 1, label);
  }
  assert.deepEqual(mine("/tmp"), before, "nothing was made in the shared /tmp");
});

test("AC-750-4: WHEN TMPDIR is the filesystem root, or a link to it THEN it exits 2 before the disk check and makes nothing there", unixOnly, () => {
  const f = fixture({ head: { "test/t.test.mjs": `${NODE_TEST}test("AC-9-13: t", () => assert.equal(1, 2));\n` } });
  const before = mine("/");
  const link = join(tmp("onrails-rootlink-"), "root");
  symlinkSync("/", link);
  // The huge floor means a script that skips the TMPDIR check still stops at the disk check, and never writes to the root.
  for (const tempDir of ["/", link]) {
    const r = run(f, { tempDir, args: ["--min-free-gb", "100000000"] });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /^red-on-main: TMPDIR is .*, the filesystem root/);
    assert.equal(r.worktrees.length, 1);
  }
  assert.deepEqual(mine("/"), before);
});

/** Waits until `ready()` is true, up to `ms`. */
async function until(ready, ms) {
  for (let waited = 0; !ready() && waited < ms; waited += 20) await sleep(20);
  return ready();
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const SLOW = `${NODE_TEST}import { writeFileSync } from "node:fs";
test("AC-9-14: slow", async () => {
  writeFileSync(process.env.PROBE, String(process.pid));
  await new Promise((resolve) => setTimeout(resolve, 30000));
});
`;

for (const [signal, code] of [["SIGTERM", 143], ["SIGINT", 130], ["SIGHUP", 129]]) {
  test(`AC-750-4: WHEN ${signal} arrives while a test runs THEN the test is killed, nothing is printed, the worktree is gone and it exits ${code}`, unixOnly, async () => {
    const f = fixture({ head: { "test/slow.test.mjs": SLOW } });
    const scratch = tmp("onrails-scratch-");
    const probe = join(tmp("onrails-probe-"), "pid");
    const child = spawn(process.execPath, argv(f), { cwd: f.dir, env: envFor(scratch, scratch, { PROBE: probe }), stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    const closed = new Promise((resolve) => child.on("close", (status, killedBy) => resolve({ status, killedBy })));
    let testPid = 0;
    try {
      assert.ok(await until(() => existsSync(probe), 10_000), "the slow test started");
      testPid = Number(readFileSync(probe, "utf8"));
      child.kill(signal);
      const result = await Promise.race([closed, sleep(5000).then(() => null)]);
      assert.ok(result, `${signal} ended the script within 5 seconds`);
      assert.deepEqual(result, { status: code, killedBy: null });
      assert.equal(stdout, "", "no table");
      assert.ok(await until(() => !alive(testPid), 2000), "the slow test was killed too");
      assert.deepEqual(readdirSync(scratch), [], "no folder is left");
      assert.equal(worktrees(f).length, 1, "git lists no worktree");
    } finally {
      child.kill("SIGKILL");
      if (testPid && alive(testPid)) process.kill(testPid, "SIGKILL");
    }
  });
}

test("AC-750-6: WHEN the pr-review skill is read THEN the tests-fail-on-main bullet follows the whole `Briefed to run them yourself?` bullet, right before step 2", () => {
  const lines = readFileSync(SKILL, "utf8").split("\n");
  const briefed = lines.findIndex((line) => line.includes("**Briefed to run them yourself?**"));
  // Since #2687 the entry's bullet is the trigger that loads the full walkthrough from references/acceptance-evidence.md.
  const bullet = lines.findIndex((line) => line.includes("**Checking `auto` acceptance evidence, or tests fail on main?**"));
  const step2 = lines.findIndex((line) => line.startsWith("2. **No test was weakened"));
  assert.ok(briefed >= 0 && bullet > briefed && step2 > bullet);
  assert.equal(bullet, step2 - 1, "right before step 2");
  assert.ok(lines.slice(briefed + 1, bullet).every((line) => line.startsWith("     ")), "only the briefed bullet's continuation lines sit between them");
  assert.ok(lines[briefed + 1].includes("insights.mjs line check"), "the continuation follows its own line");
});
