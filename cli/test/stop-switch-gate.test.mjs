// A stop set while gate.mjs waits for its lock or runs its checks still ends in GATE STOPPED, exit 3 (#1345).
// The fixture is a small copy of kit-gate.test.mjs's: a private source repo, a runner with its own lock folder.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { spawn, spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPTS = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts", import.meta.url));
const LINUX = { skip: process.platform !== "linux" && "the kit gate uses Linux flock", timeout: 40_000 };
const GIT_ENV = {
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.invalid",
};
const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: safeEnv(GIT_ENV) });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

/** A temp folder through helpers.mjs, outside /tmp: the gate refuses a parent under /tmp (as kit-gate.test.mjs does). */
function fixtureRoot() {
  const root = tmp("onrails-stop-gate-");
  const shared = realpathSync("/tmp"), parent = realpathSync(dirname(root));
  if (parent !== shared && !parent.startsWith(shared + sep)) return root;
  const previous = process.env.TMPDIR;
  try {
    process.env.TMPDIR = "/var/tmp";
    return tmp("onrails-stop-gate-");
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
}

/** A source repo whose checks pass, and a runner. `bundle` is the head's cli/bundle.mjs body. */
function fixture(bundle = "") {
  const root = fixtureRoot();
  const [dir, parent, home, lock] = ["source", "runs", "home", "lock"].map((name) => join(root, name));
  for (const path of [dir, parent, home, lock]) mkdirSync(path, { mode: 0o700 });
  const scripts = join(root, "runner/scripts");
  mkdirSync(scripts, { recursive: true });
  for (const name of ["gate.mjs", "gate-tests.mjs", "gate-process.mjs", "stop-switch.mjs"]) cpSync(join(SCRIPTS, name), join(scripts, name));
  put(root, "runner/references/gate-baseline.json", "{}");
  // #1257: the gate under test sees no other loop job; in the gate's own full run the evals suite runs beside this one.
  // #2055: it picks its test user as a non-root gate does, so a root run prints no `Tests ran as root` line.
  put(root, "runner/run.mjs", `import { main } from "./scripts/gate.mjs";
process.exitCode = await main(process.argv.slice(2), { lockDirectory: ${JSON.stringify(lock)}, quiet: { list: async () => [] }, user: { uid: 1000 } });`);
  git(dir, "init", "-q", "-b", "main");
  const marker = join(dir, ".git/onrails-stop");
  const files = {
    ".gitignore": "cli/kit/\n",
    "docs/stack.md": "- **Loop:** on\n",
    "package.json": '{"type":"module"}',
    "cli/package.json": JSON.stringify({ type: "module", scripts: {
      bundle: "node bundle.mjs", "bundle:check": "node -e 0", "versions:check": "node -e 0", "readme:check": "node -e 0",
    } }),
    "cli/bundle.mjs": `import { mkdirSync, writeFileSync } from "node:fs";\nmkdirSync("kit");\n${bundle.replace("MARKER", JSON.stringify(marker))}`,
    "scripts/sync-skills.mjs": "",
    "cli/test/safe-path-preload.mjs": "",
    "cli/test/basic.test.mjs": 'import { test } from "node:test"; test("cli basic", () => {});',
    "evals/test/basic.test.mjs": 'import { test } from "node:test"; test("eval basic", () => {});',
  };
  for (const [file, body] of Object.entries(files)) put(dir, file, body);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "fixture");
  const sha = git(dir, "rev-parse", "HEAD");
  const env = safeEnv({ HOME: home, ONRAILS_GATE_DIR: parent, ...GIT_ENV });
  return { root, dir, parent, lock, marker, sha, env, run: () => spawn(process.execPath, [join(root, "runner/run.mjs"), sha], { cwd: dir, env, encoding: "utf8" }) };
}

function collect(child) {
  const seen = { stdout: "", stderr: "", waiters: [] };
  child.stdout.setEncoding("utf8").on("data", (chunk) => { seen.stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    seen.stderr += chunk;
    seen.waiters = seen.waiters.filter(([text, done]) => !(seen.stderr.includes(text) && (done(true), true)));
  });
  seen.until = (text) => new Promise((done) => (seen.stderr.includes(text) ? done(true) : seen.waiters.push([text, done])));
  seen.done = new Promise((resolve) => child.on("close", (status) => { seen.waiters.forEach(([, done]) => done(false)); resolve(status); }));
  return seen;
}

test("AC-1345-2: a marker set while the gate waits for the lock exits 3, GATE STOPPED, with no checkout", LINUX, async () => {
  const f = fixture();
  // A bounded child holds the lock (it sleeps at most 20 seconds, and is killed below).
  const holder = spawn("flock", ["-x", f.lock, "sh", "-c", "echo held; sleep 20"], { stdio: ["ignore", "pipe", "ignore"], detached: true, env: safeEnv() });
  const release = () => { try { process.kill(-holder.pid); } catch { /* already gone */ } };
  try {
    await new Promise((ready) => holder.stdout.once("data", ready));
    const gate = collect(f.run());
    assert.ok(await gate.until("Waiting for gate lock"));
    writeFileSync(f.marker, "stopped test\n");
    release();
    const status = await gate.done;
    assert.equal(status, 3, gate.stderr);
    assert.ok(gate.stdout.startsWith(`GATE STOPPED ${f.sha} the stop marker exists`), gate.stdout);
    assert.doesNotMatch(gate.stdout + gate.stderr, /GATE (?:FAIL|PASS)/);
    assert.match(gate.stderr, /Acquired gate lock/);
    assert.deepEqual(readdirSync(f.parent), [], "no run folder, so no checkout");
  } finally {
    release();
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("AC-1345-2: a marker set while the checks run exits 3 and never prints GATE PASS", LINUX, async () => {
  const f = fixture('writeFileSync(MARKER, "stopped mid-run\\n");');
  try {
    const gate = collect(f.run());
    assert.equal(await gate.done, 3, gate.stderr);
    assert.match(gate.stdout, /^GATE STOPPED [0-9a-f]{40} the stop marker exists.*\n$/);
    assert.doesNotMatch(gate.stdout, /GATE (?:FAIL|PASS)/);
    assert.deepEqual(readdirSync(f.parent), [], "the run folder is removed");
    assert.match(readFileSync(f.marker, "utf8"), /mid-run/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("AC-1345-7: the same fixture with no stop passes", LINUX, async () => {
  const f = fixture();
  try {
    const gate = collect(f.run());
    assert.equal(await gate.done, 0, gate.stderr);
    assert.equal(gate.stdout, `GATE PASS ${f.sha}\n`);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
