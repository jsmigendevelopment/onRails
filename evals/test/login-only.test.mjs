// #1348: the evals never use an API key. A clean run uses its own signed-in config folder (--config-dir).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeEnv } from "../lib/claude.mjs";
import { tempDir } from "./failed-checks.mjs";
import { RUN, TEST_SCENARIOS, cleanSetup, skipWin } from "./harness.mjs";

const FAKE_KEY = "sk-test-not-a-key";
const KEYS = { ANTHROPIC_API_KEY: FAKE_KEY, ANTHROPIC_AUTH_TOKEN: FAKE_KEY };
const IGNORED = "ANTHROPIC_API_KEY is set and ignored: evals use subscription logins only.";
const GOOD = { steps: [{ text: "1. Who is it for?\nRecommended: flatmates." }] };
const BAD = { steps: [{ write: "app.js", content: "x" }, { text: "Built it." }] };
const EVALS = fileURLToPath(new URL("..", import.meta.url));

const dryRun = (args, env = {}) => spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", TEST_SCENARIOS, ...args],
  { encoding: "utf8", env: { ...process.env, PATH: "", ...env } });

test("claudeEnv drops every key and token, keeps HOME, and passes only listed names", () => {
  const source = { HOME: "/home/me", USERPROFILE: "C:\\me", PATH: "/bin", ...KEYS, CLAUDE_CODE_OAUTH_TOKEN: FAKE_KEY,
    ANTHROPIC_BASE_URL: "https://x.test", GH_TOKEN: FAKE_KEY, AWS_SECRET_ACCESS_KEY: FAKE_KEY };
  const env = claudeEnv(source, {});
  assert.equal(env.HOME, "/home/me");
  assert.equal(env.USERPROFILE, "C:\\me");
  for (const name of Object.keys(env)) assert.doesNotMatch(name, /KEY|TOKEN|SECRET|ANTHROPIC/, name);
  assert.ok(!Object.values(env).includes(FAKE_KEY));
});

test("claudeEnv sets CLAUDE_CONFIG_DIR from --config-dir, over the shell's own", () => {
  assert.equal(claudeEnv({ CLAUDE_CONFIG_DIR: "/mine" }, { configDir: "/clean" }).CLAUDE_CONFIG_DIR, "/clean");
  assert.equal(claudeEnv({ CLAUDE_CONFIG_DIR: "/mine" }, {}).CLAUDE_CONFIG_DIR, "/mine");
});

test("AC-1348-6: WHEN the dry run runs with a key set THEN it prints the ignored line and the subscription auth line", (t) => {
  const plain = dryRun([], KEYS);
  assert.equal(plain.status, 0, plain.stderr);
  assert.ok(plain.stdout.includes(IGNORED), plain.stdout);
  assert.match(plain.stdout, /^Auth: your own Claude Code login\b/m);
  const dir = tempDir(t);
  const clean = dryRun(["--config-dir", dir], KEYS);
  assert.equal(clean.status, 0, clean.stderr);
  assert.ok(clean.stdout.includes(IGNORED));
  assert.ok(clean.stdout.includes(`Auth: subscription login from ${realpathSync(dir)}, no personal files`), clean.stdout);
  assert.doesNotMatch(plain.stdout + clean.stdout, /api-key|clean temp HOME/);
  assert.ok(!dryRun([], { ANTHROPIC_API_KEY: "" }).stdout.includes(IGNORED));
});

for (const entry of ["CLAUDE.md", "skills", "agents", "commands", "Skills", "claude.MD"]) {
  test(`AC-1348-4: WHEN the config folder holds ${entry} THEN the runner exits 2 before any run and names it`, (t) => {
    const { run, root } = cleanSetup(t, { "*": { with: GOOD, without: BAD } });
    const dir = tempDir(t);
    if (/\.md$/i.test(entry)) writeFileSync(join(dir, entry), "# mine\n");
    else mkdirSync(join(dir, entry));
    for (const r of [run("--scenarios-dir", TEST_SCENARIOS, "--config-dir", dir), dryRun(["--config-dir", dir])]) {
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.ok(r.stderr.includes(entry), r.stderr);
    }
    assert.ok(!existsSync(join(root, "bin", "calls.jsonl")), "claude ran");
    assert.ok(!existsSync(join(root, "results")), "results were written");
  });
}

test("AC-1348-4: a missing folder, a file, or a link to a folder with skills/ stops the run with exit 2", (t) => {
  const root = tempDir(t);
  const file = join(root, "a-file");
  writeFileSync(file, "x");
  const real = join(root, "real");
  mkdirSync(join(real, "skills"), { recursive: true });
  const link = join(root, "link");
  const cases = [join(root, "missing"), file];
  try {
    symlinkSync(real, link, "junction");
    cases.push(link);
  } catch (error) {
    t.diagnostic(`links can't be made here (${error.code}); the link case is skipped`);
  }
  for (const dir of cases) {
    const r = dryRun(["--config-dir", dir]);
    assert.equal(r.status, 2, `${dir}: ${r.stdout}`);
    assert.match(r.stderr, /--config-dir/);
  }
});

test("AC-1348-5: WHEN evals/ is searched THEN ANTHROPIC_API_KEY is only in the ignored message and the tests, and the README has no key steps", () => {
  const hits = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "test" && e.name !== "results") walk(path); continue; }
      readFileSync(path, "utf8").split("\n").forEach((line, i) => line.includes("ANTHROPIC_API_KEY") && hits.push(`${e.name}:${i + 1}: ${line.trim()}`));
    }
  };
  walk(EVALS);
  assert.equal(hits.length, 1, hits.join("\n"));
  assert.ok(hits[0].startsWith("run.mjs:") && hits[0].includes(IGNORED), hits[0]);
  const readme = readFileSync(join(EVALS, "README.md"), "utf8");
  assert.doesNotMatch(readme, /api[ _-]?key|settings\/keys|Create Key|Running with a key|ANTHROPIC_/i);
  assert.match(readme, /## Clean run/);
  assert.match(readme, /CLAUDE_CONFIG_DIR=<dir> claude/);
  assert.match(readme, /--config-dir/);
  assert.doesNotMatch(readFileSync(join(EVALS, "run.mjs"), "utf8"), /api-key/);
});

test("AC-1348-1/2: WHEN a key and a token are set THEN neither reaches the child, HOME stays, and auth is login", { skip: skipWin }, (t) => {
  const { run, resultsFile, calls } = cleanSetup(t, { "*": { with: GOOD, without: BAD } }, KEYS);
  const r = run("--scenarios-dir", TEST_SCENARIOS, "--scenario", "alpha");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(IGNORED));
  const c = calls();
  assert.equal(c.length, 2);
  for (const call of c) {
    assert.ok(!call.env.names.includes("ANTHROPIC_API_KEY") && !call.env.names.includes("ANTHROPIC_AUTH_TOKEN"), call.env.names.join(","));
    assert.equal(call.env.HOME, process.env.HOME);
  }
  assert.equal(resultsFile().runs[0].auth, "login");
});

test("AC-1348-3: WHEN --config-dir names an empty folder THEN the child gets CLAUDE_CONFIG_DIR and auth is login-clean", { skip: skipWin }, (t) => {
  const { run, resultsFile, calls } = cleanSetup(t, { "*": { with: GOOD, without: BAD } }, KEYS);
  const dir = tempDir(t);
  writeFileSync(join(dir, ".credentials.json"), "{}"); // what a sign-in leaves; not a personal entry
  const r = run("--scenarios-dir", TEST_SCENARIOS, "--scenario", "alpha", "--config-dir", dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const call of calls()) assert.equal(call.env.CLAUDE_CONFIG_DIR, realpathSync(dir));
  assert.equal(resultsFile().runs[0].auth, "login-clean");
});
