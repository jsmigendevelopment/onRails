// #779: `npm test` is green where the release runs. The release's runner is a clean Linux machine: a umask that lets
// the group write, a system git config that trusts every folder, and a go in /usr/bin. These tests pin the three
// things that make that so: the release runs the suite on Node 22 and 24.22.3, the suite passes under umask 002,
// and the process registry starts under umask 002 in a fresh repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { chmodSync, existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "../src/procs-store.mjs";
import { gateEnv } from "../../.agents/skills/coordinate/scripts/gate-process.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { SCRIPT } from "./procs-fake.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(HERE, "..", "..");
const CLI = join(HERE, "..", "bin", "cli.mjs");
// A nested run reports in TAP, uncoloured, and is not a subtest of this run (as safe-path.test.mjs runs one).
const NESTED = { NODE_TEST_CONTEXT: undefined, FORCE_COLOR: undefined, NO_COLOR: undefined };

/** Runs a command with the group-write bit left in the umask, as a shared machine's login gives (002). */
const underUmask002 = (command, args, { cwd, env, timeout }) => spawnSync("/bin/sh", ["-c", 'umask 002; exec "$@"', "sh", command, ...args], { cwd, env, timeout, encoding: "utf8" });

/** The text of one job in release.yml: from its two-space key to the next job or the end of the file. */
function job(name) {
  const text = readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8");
  const start = text.search(new RegExp(`^  ${name}:$`, "m"));
  assert.ok(start >= 0, `release.yml has no ${name} job`);
  const rest = text.slice(start + 1);
  const next = rest.search(/^ {2}[a-z][\w-]*:$/m);
  return next < 0 ? rest : rest.slice(0, next);
}

test("AC-779-1: WHEN the release runs THEN `npm run bundle && npm test` runs on ubuntu-latest with Node 22 and with Node 24.22.3, and the test job cannot publish", () => {
  const text = readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8");
  const testJob = job("test");
  assert.match(testJob, /runs-on: ubuntu-latest/);
  assert.match(testJob, /node: \[22, 24\.22\.3\]/, "both Node versions");
  assert.match(testJob, /node-version: \$\{\{ matrix\.node \}\}/, "setup-node reads the matrix");
  assert.match(testJob, /- run: npm run bundle && npm test\n\s+working-directory: cli/);
  assert.match(testJob, /fail-fast: false/, "one version's red run doesn't hide the other's");
  // Nothing in the test job tags, bumps, publishes or holds a token: those stay in the publish job.
  assert.doesNotMatch(testJob, /id-token|environment:|npm publish|secrets\.|permissions:/);
  assert.equal(text.match(/npm publish/g).length, 1, "one publish command in the file");
  assert.match(job("publish"), /npm publish --provenance --access public/, "and it is the publish job's");
  assert.match(text, /^on:\n {2}push:\n {4}tags: \["v\*"\]\n/m, "the trigger is still a v* tag and nothing else");
  assert.match(job("publish"), /node-version: 24\.22\.3/, "the publish job still runs the suite on 24.22.3");
});

test("AC-779-1: WHEN the release runs THEN the publish job still runs the suite on Node 24.22.3 before it publishes", () => {
  const publish = job("publish");
  const steps = publish.split("\n").map((line) => line.trim());
  const suite = steps.indexOf("- run: npm run bundle && npm test");
  const upload = steps.findIndex((line) => line.startsWith("- run: npm publish"));
  assert.ok(suite > 0 && upload > suite, "the suite runs before npm publish");
});

test("AC-779-2: WHEN the procs-store tests run under umask 002 THEN they pass", unixOnly, () => {
  const file = join(HERE, "procs-store.test.mjs");
  const r = underUmask002(process.execPath, ["--test", "--test-reporter=tap", file], { env: safeEnv(NESTED), timeout: 120_000 });
  assert.equal(r.status, 0, r.stdout.slice(-2000));
  assert.match(r.stdout, /^# pass [1-9]/m, "the file ran");
  assert.match(r.stdout, /^# fail 0$/m);
});

test("AC-1523-2: WHEN procs-store runs in a copy of the gate's step environment THEN it passes", unixOnly, () => {
  // The gate's run folder is this user's own, so every folder above a test's temp folder is too, where under /tmp
  // root's are (#1523). gateEnv makes the step's private HOME, TMPDIR and cache there, and the gate sets umask 022.
  const env = gateEnv(join(tmp("onrails-gate-run-"), "step-1"), { checks: true });
  const args = ["--test", "--require", "./test/safe-path-preload.mjs", "--test-reporter=tap", "./test/procs-store.test.mjs"];
  const r = spawnSync("/bin/sh", ["-c", 'umask 022; exec "$@"', "sh", process.execPath, ...args], { cwd: join(HERE, ".."), env, timeout: 120_000, encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout.slice(-2000));
  assert.match(r.stdout, /^# pass [1-9]/m, "the file ran");
  assert.match(r.stdout, /^# fail 0$/m);
});

/** A fresh git repo the way a shared machine makes one: `git init` under umask 002 and a 0775 root (a temp folder starts at 0700). */
function freshRepo() {
  const cwd = tmp("onrails-umask-repo-"), home = tmp("onrails-umask-home-");
  const env = safeEnv({ HOME: home, USERPROFILE: home, ONRAILS_THREAD: "umask-779", CLAUDE_CODE_SESSION_ID: "umask-779-session" });
  chmodSync(cwd, 0o775);
  assert.equal(underUmask002("git", ["init", "--quiet"], { cwd, env, timeout: 30_000 }).status, 0);
  // The shape the test claims to cover: the repo root and .git can be written by the group.
  assert.equal(lstatSync(cwd).mode & 0o777, 0o775, "the repo root is 775");
  assert.equal(lstatSync(join(cwd, ".git")).mode & 0o777, 0o775, ".git is 775");
  return { cwd, env };
}

test("AC-779-3: WHEN a registered process starts under umask 002 in a fresh repo THEN it starts, or stops with one line that says what to run", unixOnly, () => {
  const { cwd, env } = freshRepo();
  const registry = join(cwd, ".onrails", "procs.json");
  const script = (...args) => underUmask002(process.execPath, [SCRIPT, ...args], { cwd, env, timeout: 30_000 });
  const started = script("start", "--why", "the umask test", "--until", "this test ends", "--", process.execPath, "-e", "setInterval(() => {}, 1000)");
  const pid = existsSync(registry) ? load(registry)[0]?.pid : undefined;
  try {
    if (started.status === 0) {
      assert.match(started.stdout, /^p[0-9a-f]{4} /, "it started, and says which one");
      assert.ok(pid, "it is in the registry");
      assert.equal(lstatSync(registry).mode & 0o022, 0, "the registry itself is never group- or world-writable");
      assert.equal(lstatSync(join(cwd, ".onrails")).mode & 0o022, 0, "nor is its folder");
      assert.match(script("list").stdout, new RegExp(`pid ${pid}`));
      assert.match(script("stop", "mine").stdout, /Stopped p[0-9a-f]{4}/);
    } else {
      const lines = started.stdout.trim().split("\n");
      assert.equal(lines.length, 1, `one line, not ${lines.length}: ${started.stdout}`);
      assert.match(lines[0], /\brun\b/i, "and it says what to run");
      assert.equal(pid, undefined, "nothing was started");
    }
  } finally {
    if (pid) try { process.kill(pid, "SIGKILL"); } catch { /* already stopped */ }
  }
});

test("AC-779-3: WHEN npx onrails ps runs under umask 002 in a fresh repo after a start THEN it lists the process, and never says the registry can be written by others", unixOnly, () => {
  const { cwd, env } = freshRepo();
  const ps = () => underUmask002(process.execPath, [CLI, "ps"], { cwd, env, timeout: 30_000 });
  assert.equal(ps().stdout.trim(), "Nothing registered is running.");
  const started = underUmask002(process.execPath, [SCRIPT, "start", "--why", "the umask test", "--until", "this test ends", "--", process.execPath, "-e", "setInterval(() => {}, 1000)"],
    { cwd, env, timeout: 30_000 });
  const registry = join(cwd, ".onrails", "procs.json");
  const pid = existsSync(registry) ? load(registry)[0]?.pid : undefined;
  try {
    if (started.status === 0) {
      const listed = ps();
      assert.equal(listed.status, 0, listed.stdout + listed.stderr);
      assert.match(listed.stdout, new RegExp(`pid ${pid}`));
      assert.doesNotMatch(listed.stdout, /can be written by other users/);
    } else {
      const lines = started.stdout.trim().split("\n");
      assert.equal(lines.length, 1, `one line, not ${lines.length}: ${started.stdout}`);
      assert.match(lines[0], /\brun\b/i, "and it says what to run");
    }
  } finally {
    if (pid) try { process.kill(pid, "SIGKILL"); } catch { /* already stopped */ }
  }
});

test("AC-779-4: WHEN a pull request runs check-skills THEN its check job runs `npm run bundle && npm test` on Node 22 and on Node 24.22.3, and one version's red run doesn't hide the other's", () => {
  const text = readFileSync(join(ROOT, ".github", "workflows", "check-skills.yml"), "utf8");
  const start = text.search(/^ {2}check:$/m);
  assert.ok(start >= 0, "check-skills.yml has no check job");
  const rest = text.slice(start + 1);
  const next = rest.search(/^ {2}[a-z][\w-]*:$/m);
  const check = next < 0 ? rest : rest.slice(0, next);
  assert.match(check, /node: \[22, 24\.22\.3\]/, "both Node versions, the second being the one the release publishes on");
  assert.match(check, /fail-fast: false/);
  assert.match(check, /node-version: \$\{\{ matrix\.node \}\}/, "setup-node reads the matrix");
  assert.match(check, /- run: npm run bundle && npm test\n\s+working-directory: cli/);
  assert.match(text, /^on:\n {2}push:\n {4}branches: \[main\]\n {2}pull_request:\n/m, "it still runs on every pull request");
});

/** True when a job's text has the YAML key at the start of a line or of a step (`- key:`), quoted or not. A comment doesn't count. */
const hasKey = (block, key) => new RegExp(`^\\s*(?:-\\s+)?["']?${key}["']?\\s*:`, "m").test(block);

/** The jobs a job lists under `needs`: a scalar, a flow list (`[a, b]`) or a block list. */
function needsOf(block) {
  const lines = block.split("\n");
  const at = lines.findIndex((line) => /^ {4}needs\s*:/.test(line));
  if (at < 0) return [];
  const inline = lines[at].replace(/^ {4}needs\s*:/, "").replace(/#.*/, "").replace(/[[\]"']/g, "");
  const listed = inline.split(",").map((name) => name.trim()).filter(Boolean);
  for (const line of lines.slice(at + 1)) {
    const item = line.match(/^ {4,6}- +(.+?)\s*$/);
    if (!item) break;
    listed.push(item[1].replace(/["']/g, ""));
  }
  return listed;
}

test("AC-816-1: WHEN the release runs THEN the publish job waits for the test job (`needs: test`), and the test job still runs both Node legs", () => {
  const publish = job("publish");
  assert.match(publish, /^ {4}needs: test$/m, "publish waits for the test job, so a red or unfinished leg stops the publish");
  assert.doesNotMatch(publish, /if: *(always|failure|cancelled)\(\)/, "and nothing in publish lets it run past a red test job");
  const testJob = job("test");
  assert.match(testJob, /node: \[22, 24\.22\.3\]/, "the test job still runs Node 22 and Node 24.22.3");
  assert.match(testJob, /fail-fast: false/, "each leg runs to its end, so neither red hides the other");
  assert.doesNotMatch(testJob, /needs:/, "the test job waits for nothing, so it cannot form a cycle with publish");
  assert.ok(needsOf(publish).includes("test"), "publish's needs includes test, whether written as a scalar or a list");
  // Any `if:` on publish, job or step, can run it past a red test job: `always()`, `!cancelled()`, `failure()` or a custom check.
  assert.ok(!hasKey(publish, "if"), "publish has no `if:` key at all, on the job or on a step");
  // `continue-on-error` on the job or on one of its steps turns a red leg green, so `needs` passes.
  assert.ok(!hasKey(testJob, "continue-on-error"), "the test job and its steps have no `continue-on-error` key");
});
