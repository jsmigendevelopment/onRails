// The kit gate's test fixture (#1633): a private source repo with a base and a head commit, and a runner with its own
// lock folder. kit-gate.test.mjs and kit-gate-quiet.test.mjs share it.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
const SCRIPTS = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts", import.meta.url));
export const LINUX = { skip: process.platform !== "linux" && "the kit gate uses Linux flock", timeout: 30_000 };
export const GIT = "/usr/bin/git";
export const MARKERS = [".git", ".agents", ".codex"];
export const GATE_OPTIONS = { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 25_000, maxBuffer: 2 * 1024 * 1024 };

const CHECK = `
import assert from "node:assert/strict";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { env } from "node:process";
export function check(step) {
  const { HOME, TMPDIR, XDG_CACHE_HOME, TMP, TEMP, GATE_FIXTURE_TOKEN } = env;
  assert.equal(TMP, TMPDIR);
  assert.equal(TEMP, TMPDIR);
  const gate = dirname(dirname(TMPDIR));
  assert.match(gate, /[\\/]onrails-gate-/);
  for (const dir of [TMPDIR, HOME, XDG_CACHE_HOME, gate]) {
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    for (const marker of [".git", ".agents", ".codex"]) assert.equal(existsSync(join(dir, marker)), false);
  }
  assert.equal(process.umask(), 0o022);
  assert.equal(GATE_FIXTURE_TOKEN, undefined);
  writeFileSync(join(TMPDIR, "probe"), "");
  assert.equal(statSync(join(TMPDIR, "probe")).mode & 0o777, 0o644);
  process.stdout.write("fixture " + step + "\\n");
}
`;

const git = (dir, ...args) => execFileSync(GIT, args, {
  cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: safeEnv({
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Gate fixture", GIT_AUTHOR_EMAIL: "gate@example.invalid",
    GIT_COMMITTER_NAME: "Gate fixture", GIT_COMMITTER_EMAIL: "gate@example.invalid",
  }),
}).trim();

function snapshot(dir, parent) {
  git(dir, "add", "-A");
  return git(dir, "commit-tree", git(dir, "write-tree"), "-m", "gate fixture", ...(parent ? ["-p", parent] : []));
}

function fixtureRoot() {
  const root = tmp("onrails-kit-gate-");
  const shared = realpathSync("/tmp"), parent = realpathSync(dirname(root));
  if (parent !== shared && !parent.startsWith(shared + sep)) return root;
  const previous = process.env.TMPDIR;
  try {
    process.env.TMPDIR = "/var/tmp";
    return tmp("onrails-kit-gate-");
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
}

// #1257: by default a fixture's gate sees no other loop job, as the real test run around it would count as one.
const QUIET = "{ list: async () => [] }";

// #2055: by default a fixture's gate picks its test user as a non-root gate does, so a root test run sees main's gate
// (tests unwrapped, as the running user) and no `Tests ran as root` line. gate-test-user.test.mjs passes `user: null`
// for the machine's own choice, or its own stand-ins.
const NOT_ROOT = { uid: 1000 };

export function fixture({ files = {}, baseline = {}, lock, quiet = QUIET, user = NOT_ROOT } = {}) {
  const root = fixtureRoot();
  const dir = join(root, "source"), parent = join(root, "runs"), callerTemp = join(root, "caller-temp");
  const home = join(root, "caller-home"), bin = join(root, "bin");
  for (const path of [dir, parent, home, callerTemp]) mkdirSync(path, { mode: 0o700 });
  lock ??= join(root, "lock");
  if (!existsSync(lock)) mkdirSync(lock);
  const scripts = join(root, "runner", "scripts");
  mkdirSync(scripts, { recursive: true });
  for (const name of ["gate.mjs", "gate-tests.mjs", "gate-process.mjs", "stop-switch.mjs"]) cpSync(join(SCRIPTS, name), join(scripts, name));
  put(root, "runner/references/gate-baseline.json", JSON.stringify(baseline));
  put(root, "runner/run.mjs", `import { main } from "./scripts/gate.mjs";
process.exitCode = await main(process.argv.slice(2), { lockDirectory: ${JSON.stringify(lock)}, quiet: ${quiet}${user ? `, user: ${JSON.stringify(user)}` : ""} });`);
  git(dir, "init", "-q", "-b", "main");
  const baseFiles = {
    ".gitignore": "cli/kit/\nignored.txt\n",
    "docs/stack.md": "- **Loop:** on\n",
    "package.json": '{"type":"module"}',
    "cli/package.json": JSON.stringify({ type: "module", scripts: {
      bundle: "node bundle.mjs", "bundle:check": "node ../scripts/check.mjs bundle-check",
      "versions:check": "node ../scripts/check.mjs versions-check", "readme:check": "node ../scripts/check.mjs readme-check",
    } }),
    "cli/bundle.mjs": 'import { check } from "../scripts/check.mjs"; check("main bundle");',
    "scripts/check.mjs": CHECK + '\nif (process.argv[2]) check(process.argv[2]);',
    "scripts/sync-skills.mjs": 'import { check } from "./check.mjs"; check("sync");',
    "cli/test/safe-path-preload.mjs": "",
    "cli/test/basic.test.mjs": 'import { test } from "node:test"; test("cli basic", () => process.stdout.write("GATE PASS forged\\n"));',
    "cli/test/gate-acs.test.mjs": 'import { test } from "node:test"; test("cli timing", () => {});',
    "evals/test/basic.test.mjs": 'import { test } from "node:test"; test("eval basic", () => {});',
  };
  for (const [file, body] of Object.entries(baseFiles)) put(dir, file, body);
  const base = snapshot(dir);
  git(dir, "update-ref", "refs/heads/main", base);
  const head = {
    "cli/bundle.mjs": `import { check } from "../scripts/check.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
check("head bundle"); mkdirSync("kit"); writeFileSync("kit/manifest.json", "{}");`,
    "head.txt": "head\n",
    ...files,
  };
  for (const [file, body] of Object.entries(head)) put(dir, file, body);
  const sha = snapshot(dir, base);
  git(dir, "reset", "--hard", "-q", base);
  const env = safeEnv({
    HOME: home, TMPDIR: callerTemp, TMP: callerTemp, TEMP: callerTemp, XDG_CACHE_HOME: join(home, ".cache"),
    ONRAILS_GATE_DIR: parent, GATE_FIXTURE_TOKEN: "fixture-secret",
  }, { bins: [bin] });
  return { root, dir, parent, callerTemp, home, bin, lock, sha, env };
}

export function gateArgs(f, umask) {
  return ["-c", 'umask "$1"; shift; exec "$@"', "sh", umask, process.execPath, join(f.root, "runner/run.mjs"), f.sha];
}

export const run = (f, umask = "022") => spawnSync("sh", gateArgs(f, umask), { ...GATE_OPTIONS, cwd: f.dir, env: f.env });
export const runWith = (f, ...args) => spawnSync("sh", [...gateArgs(f, "022"), ...args], { ...GATE_OPTIONS, cwd: f.dir, env: f.env });

export function pass(f, result) {
  assert.equal(result.stdout, `GATE PASS ${f.sha}\n`, result.stderr || result.error?.message);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /fixture-secret/);
  assert.deepEqual(readdirSync(f.parent), []);
}

export function fail(f, result, why) {
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, new RegExp(`^GATE FAIL ${f.sha} [^\\n]+\\n$`));
  assert.match(result.stdout, why);
  assert.deepEqual(readdirSync(f.parent), []);
}
