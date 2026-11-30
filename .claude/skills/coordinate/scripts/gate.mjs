#!/usr/bin/env node
// Run from the kit repository with Node 22+, Git, npm and flock on PATH.
// Usage: gate.mjs <sha> <pr-number|-> <main-sha>
// ONRAILS_GATE_DIR defaults to /var/tmp/onrails-gate. Override ONRAILS_GATE_LOCK only with a path
// shared by every caller on the machine. Use main's copy of this script and pass locally verified commits.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync,
  readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_DIR = "/var/tmp/onrails-gate";
const STEP_MS = 15 * 60_000;
const LOCK_SECONDS = 30 * 60;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const TIMING = new Set([
  "addon-lint-guards", "config-get-generic", "gate-acs", "issue-size-loosening", "lesson-forms",
  "procs-longrun", "red-on-main-base", "supply-chain-2b", "supply-chain-2b-hosts",
  "suspicious-code", "suspicious-shell-rules",
].map((name) => `cli/test/${name}.test.mjs`));
const log = (line) => process.stderr.write(line + "\n");
const summaryKeys = ["tests", "passed", "failed", "cancelled", "skipped", "todo"];
const totals = () => Object.fromEntries(summaryKeys.map((key) => [key, 0]));

let signal, active;
function stopGroup(child) {
  if (!child?.pid) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

// Tests start their own node runs. Those must not inherit this reporter and write over the shared results file.
delete process.env.NODE_OPTIONS;

// The runner yields only the fields needed to compare results, omitting thrown error objects and their payloads.
export default async function* report(events) {
  for await (const { type, data } of events) {
    if (type === "test:summary" && !data.file) yield JSON.stringify({ counts: data.counts }) + "\n";
    if (type !== "test:fail") continue;
    const error = data.details?.error;
    if (data.todo || data.skip || error?.failureType === "subtestsFailed") continue;
    const name = error?.exitCode !== undefined ? "test file exited" : data.name;
    yield JSON.stringify({ file: data.file, name }) + "\n";
  }
}

function privateDir(path) {
  mkdirSync(path, { mode: 0o700 });
  return path;
}

function commandEnv(step) {
  // Drop caller credentials and runtime overrides. The executable search path is the only inherited setting.
  const env = {
    PATH: (process.env.PATH ?? "/usr/bin:/bin").split(delimiter).filter(isAbsolute).join(delimiter),
    LC_ALL: "C", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_NO_REPLACE_OBJECTS: "1",
    GIT_TERMINAL_PROMPT: "0", npm_config_ignore_scripts: "true", npm_config_update_notifier: "false",
  };
  if (!step) return env;
  const temp = privateDir(join(step, "tmp"));
  const cache = privateDir(join(step, "cache"));
  return {
    ...env, HOME: privateDir(join(step, "home")), XDG_CACHE_HOME: cache, npm_config_cache: cache,
    TMPDIR: temp, TMP: temp, TEMP: temp,
  };
}

function command(file, args, options) {
  const { cwd, env, stdout = 2, cleanup, fd, timeout = STEP_MS } = options;
  if (signal && !cleanup) throw new Error(`interrupted by ${signal}`);
  return new Promise((done) => {
    const child = spawn(file, args, { cwd, env, detached: true, stdio: ["ignore", stdout, 2, ...(fd === undefined ? [] : [fd])] });
    if (!cleanup) active = child;
    let problem;
    const timer = setTimeout(() => {
      problem = "timed out";
      stopGroup(child);
    }, timeout);
    child.once("error", (error) => { problem = error.code ?? "could not start"; });
    child.once("exit", () => stopGroup(child));
    child.once("close", (code, killed) => {
      clearTimeout(timer);
      active = null;
      done({ problem: problem ?? (code === 0 ? null : killed ?? `exit ${code}`) });
    });
  });
}

async function git(env, cwd, args, cleanup = false) {
  const capture = join(env.TMPDIR, "git-output");
  const stdout = openSync(capture, "w", 0o600);
  try {
    const how = await command("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd, env, cleanup, stdout, timeout: 60_000,
    });
    if (how.problem) throw new Error(`git ${args[0]} failed (${how.problem})`);
    return readFileSync(capture, "utf8");
  } finally {
    closeSync(stdout);
  }
}

async function cleanStatus(env, tree, when, cleanup = false) {
  const status = await git(env, tree, ["status", "--porcelain", "--ignored", "--untracked-files=all"], cleanup);
  if (!status) return null;
  log(`worktree is dirty ${when}`);
  log(status.trimEnd());
  return `worktree is dirty ${when}`;
}

// cli/kit is ignored build output the tests need. Check that it stayed as the bundle left it before removing it.
function kitFiles(dir) {
  const files = new Map();
  function visit(path, name) {
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      for (const child of readdirSync(path)) visit(join(path, child), name ? `${name}/${child}` : child);
    } else {
      const contents = stat.isFile() ? createHash("sha256").update(readFileSync(path)).digest("hex")
        : stat.isSymbolicLink() ? readlinkSync(path) : "";
      files.set(name, `${stat.mode}:${contents}`);
    }
  }
  if (existsSync(dir)) visit(dir, "");
  return files;
}

function removeKit(dir, built) {
  if (!built) return null;
  const after = kitFiles(dir);
  const changed = [...new Set([...built.keys(), ...after.keys()])].filter((file) => built.get(file) !== after.get(file));
  for (const file of changed) log(`generated file changed: cli/kit/${file}`);
  rmSync(dir, { recursive: true, force: true });
  return changed.length ? "worktree is dirty after checks" : null;
}

async function worktree(run, env, label, sha, check) {
  const source = process.cwd();
  const tree = join(run, label);
  const kit = join(tree, "cli", "kit");
  let added = false;
  try {
    await git(env, source, ["worktree", "add", "--detach", "--", tree, sha]);
    added = true;
    const observed = (await git(env, tree, ["rev-parse", "HEAD"])).trim();
    if (observed !== sha) throw new Error(`wrong commit in ${label} worktree`);
    let dirty = await cleanStatus(env, tree, "before checks");
    if (dirty) throw new Error(dirty);
    await git(env, tree, ["clean", "-ffdx"]);
    dirty = await cleanStatus(env, tree, "before checks");
    if (dirty) throw new Error(dirty);
    let built, result, generated;
    try {
      const bundle = await step(run, label, tree, "npm", ["run", "bundle"], { folder: "cli" });
      if (!bundle.problem && existsSync(join(kit, "manifest.json"))) built = kitFiles(kit);
      result = await check(tree, bundle.problem);
    } finally {
      generated = removeKit(kit, built);
      dirty = await cleanStatus(env, tree, "after checks", true);
    }
    return { ...result, dirty: dirty ?? generated };
  } finally {
    // A signal during git's checkout can arrive before git has returned success.
    const registered = added || (await git(env, source, ["worktree", "list", "--porcelain", "-z"], true))
      .split("\0").includes(`worktree ${tree}`);
    if (registered) await git(env, source, ["worktree", "remove", "--force", "--", tree], true);
  }
}

function readReport(path, cwd) {
  const files = new Map();
  let counts;
  if (!existsSync(path)) return { files, counts };
  for (const line of readFileSync(path, "utf8").trim().split("\n").filter(Boolean)) {
    const entry = JSON.parse(line);
    if (entry.counts) {
      counts = entry.counts;
      continue;
    }
    if (!entry.file || !entry.name) continue;
    const file = relative(cwd, resolve(cwd, entry.file));
    if (file === ".." || file.startsWith(`..${sep}`) || isAbsolute(file)) continue;
    const names = files.get(file) ?? [];
    names.push(entry.name);
    files.set(file, names);
  }
  return { files, counts };
}

// npm appends arguments after the evals glob. Put the concurrency flag before it without changing the npm script.
function serializeEvals(env, dir) {
  const node = env.PATH.split(delimiter).map((folder) => join(folder, "node")).find((path) => {
    try {
      accessSync(path, constants.X_OK);
      return lstatSync(path).isSymbolicLink() || lstatSync(path).isFile();
    } catch (error) {
      if (["ENOENT", "ENOTDIR", "EACCES"].includes(error.code)) return false;
      throw error;
    }
  });
  if (!node) throw new Error("node is missing from PATH");
  const bin = privateDir(join(dir, "bin"));
  const executable = "'" + node.replaceAll("'", "'\\''") + "'";
  writeFileSync(join(bin, "node"), `#!/bin/sh
if [ "$1" = --test ]; then
  exec ${executable} --test-concurrency=1 "$@"
fi
exec ${executable} "$@"
`, { mode: 0o700 });
  env.PATH = bin + delimiter + env.PATH;
}

async function step(run, label, tree, file, args, { folder = ".", tests = false, serialEvals = false } = {}) {
  const dir = mkdtempSync(join(run, "step-"));
  const env = commandEnv(dir);
  const results = join(dir, "results.jsonl");
  if (tests) {
    // npm puts extra arguments after the script's test glob, where Node 22 no longer treats them as runner options.
    env.NODE_OPTIONS = `--test-reporter=tap --test-reporter-destination=stdout --test-reporter=${import.meta.url} `
      + `--test-reporter-destination=${JSON.stringify(results)}`;
  }
  if (serialEvals) serializeEvals(env, dir);
  log(`[${label}] ${file} ${args.join(" ")}`);
  const result = await command(file, args, { cwd: join(tree, folder), env });
  if (result.problem) log(`[${label}] step failed (${result.problem})`);
  return tests ? { ...result, ...readReport(results, tree) } : result;
}

function cliFiles(tree) {
  const dir = join(tree, "cli", "test");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith(".test.mjs"))
    .sort().map((name) => `cli/test/${name}`);
}

function nodeTests(files, cli, concurrency) {
  return ["--test", `--test-concurrency=${concurrency}`, ...(cli ? ["--require", "./test/safe-path-preload.mjs"] : []),
    ...files.map((file) => `./${cli ? file.slice(4) : file}`)];
}

function addCounts(total, counts) {
  for (const key of summaryKeys) total[key] += counts[key];
}

function logTotals(label, counts) {
  log(`${label} totals: ${counts.tests} tests, ${counts.passed} passed, ${counts.failed} failed, `
    + `${counts.cancelled} cancelled, ${counts.skipped} skipped, ${counts.todo} todo`);
}

async function checkHead(run, tree, bundleProblem) {
  const problems = bundleProblem ? ["bundle"] : [];
  for (const [name, file, args, folder] of [
    ["skills sync", "node", ["scripts/sync-skills.mjs", "--check"], "."],
    ...["bundle:check", "versions:check", "readme:check"].map((name) => [name, "npm", ["run", name], "cli"]),
  ]) {
    if ((await step(run, "head", tree, file, args, { folder })).problem) problems.push(name);
  }
  const files = cliFiles(tree);
  const plain = files.filter((file) => !TIMING.has(file));
  const timing = files.filter((file) => TIMING.has(file));
  const plans = [
    ...(plain.length ? [["CLI tests", "node", nodeTests(plain, true, 4), "cli"]] : []),
    ...(timing.length ? [["CLI timing tests", "node", nodeTests(timing, true, 1), "cli"]] : []),
    ["evals", "npm", ["run", "test:evals"], "."],
  ];
  if (!files.length) problems.push("no CLI test files");
  const counts = totals(), failures = new Map();
  for (const [name, file, args, folder] of plans) {
    const result = await step(run, "head", tree, file, args, { folder, tests: true, serialEvals: name === "evals" });
    if (result.problem || !result.counts) problems.push(name);
    if (result.counts) addCounts(counts, result.counts);
    for (const [path, names] of result.files) failures.set(path, names);
  }
  logTotals("Head", counts);
  return { problems, failures };
}

async function checkMain(run, tree, bundleProblem, files) {
  if (bundleProblem) throw new Error("main bundle failed");
  const reports = new Map();
  for (const file of files) {
    const cli = file.startsWith("cli/test/");
    if (!cli && !file.startsWith("evals/test/")) continue;
    if (!existsSync(join(tree, file))) {
      reports.set(file, { names: [], counts: totals() });
      continue;
    }
    const result = await step(run, "main", tree, "node", nodeTests([file], cli, 1),
      { folder: cli ? "cli" : ".", tests: true });
    if (!result.counts) throw new Error("main test run did not finish");
    reports.set(file, { names: result.files.get(file) ?? [], counts: result.counts });
  }
  return { reports };
}

function readCache(path) {
  if (!existsSync(path)) return new Map();
  try {
    return new Map(JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    log(`main comparison cache could not be read (${error.code ?? "invalid data"})`);
    return new Map();
  }
}

async function compareMain(base, run, env, sha, failures) {
  const path = join(base, `main-v1-${process.version}-${sha}.json`);
  const cached = readCache(path);
  const missing = [...failures.keys()].filter((file) => !cached.has(file));
  if (missing.length) {
    const { reports, dirty } = await worktree(run, env, "main", sha, (tree, bundleProblem) =>
      checkMain(run, tree, bundleProblem, missing));
    if (dirty) throw new Error(`main ${dirty}`);
    for (const [file, record] of reports) cached.set(file, record);
    const next = join(run, "main-cache.json");
    writeFileSync(next, JSON.stringify([...cached]) + "\n", { mode: 0o600 });
    renameSync(next, path);
  }
  const counts = totals();
  for (const [file, names] of failures) {
    const record = cached.get(file);
    if (record) addCounts(counts, record.counts);
    for (const name of names) {
      const result = !record ? "main result unavailable" : record.names.includes(name) ? "also fails on main" : "new";
      log(`${file} — ${name}: ${result}`);
    }
  }
  logTotals("Main comparison", counts);
}

function baseDir() {
  const requested = resolve(process.env.ONRAILS_GATE_DIR ?? DEFAULT_DIR);
  const forbidden = ["/tmp", join(homedir(), ".cache"), process.env.XDG_CACHE_HOME].filter(Boolean);
  const assertOutside = (dir) => {
    for (const path of forbidden) {
      const root = existsSync(path) ? realpathSync(path) : resolve(path);
      if (dir === root || dir.startsWith(root + sep)) throw new Error("gate folder must be outside shared temp and cache");
    }
  };
  assertOutside(requested);
  // Resolve the existing parent before making anything, in case the name leads into shared temp through a symlink.
  const parent = realpathSync(resolve(requested, ".."));
  assertOutside(parent);
  mkdirSync(requested, { mode: 0o700, recursive: true });
  const base = realpathSync(requested);
  assertOutside(base);
  const stat = lstatSync(base);
  if (stat.uid !== process.getuid() || (stat.mode & 0o022)) throw new Error("gate folder must be owned by the caller and protected from writes by others");
  return base;
}

async function gate([sha, pr, main, ...extra]) {
  if (!SHA.test(sha) || !SHA.test(main) || !/^(?:-|[1-9]\d*)$/.test(pr) || extra.length) {
    throw new Error("usage: gate.mjs <sha> <pr-number|-> <main-sha>");
  }
  process.umask(0o022);
  const base = baseDir();
  const env = commandEnv();
  const lock = resolve(process.env.ONRAILS_GATE_LOCK ?? join(DEFAULT_DIR, "gate.lock"));
  const fd = openSync(lock, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o644);
  let run;
  try {
    if (!fstatSync(fd).isFile()) throw new Error("gate lock must be a regular file");
    log("waiting for gate lock");
    const lockResult = await command("flock", ["-x", "-w", String(LOCK_SECONDS), "3"], { env, fd, timeout: LOCK_SECONDS * 1000 + 1000 });
    if (lockResult.problem) throw new Error(`could not acquire gate lock (${lockResult.problem})`);
    log("acquired gate lock");
    run = mkdtempSync(join(base, "run-"));
    const gitEnv = commandEnv(privateDir(join(run, "git")));
    const result = await worktree(run, gitEnv, "head", sha, (tree, bundleProblem) => checkHead(run, tree, bundleProblem));
    if (result.dirty) throw new Error(result.dirty);
    if (result.failures.size) await compareMain(base, run, gitEnv, main, result.failures);
    if (result.problems.length) throw new Error(`failed: ${result.problems.join(", ")}`);
  } finally {
    try {
      if (run) rmSync(run, { recursive: true, force: true });
    } finally {
      closeSync(fd);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const name of signals) process.on(name, () => {
    signal ??= name;
    stopGroup(active);
  });
  const sha = SHA.test(process.argv[2]) ? process.argv[2] : "-";
  let reason;
  try {
    await gate(process.argv.slice(2));
  } catch (error) {
    reason = error.code ?? error.message;
  }
  if (signal) reason = `interrupted by ${signal}`;
  if (reason) {
    process.stdout.write(`GATE FAIL ${sha} ${reason.replace(/[\r\n]/g, " ")}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(`GATE PASS ${sha}\n`);
  }
}
