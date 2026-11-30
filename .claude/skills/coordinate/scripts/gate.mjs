#!/usr/bin/env node
// Run from the kit repository with Node 22+, Git, npm and flock on PATH.
// Usage: gate.mjs <sha> <pr-number|-> <main-sha>
// ONRAILS_GATE_DIR defaults to /var/tmp/onrails-gate. Override ONRAILS_GATE_LOCK only with a path
// shared by every caller on the machine. Use main's copy of this script and pass locally verified commits.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync,
  readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { builtKit, changedKitFiles } from "./gate-kit.mjs";
import report, { compareTests, incompleteSuites, readReport, runnerPath, runTestSuites, serializeEvals } from "./gate-tests.mjs";

const DEFAULT_DIR = "/var/tmp/onrails-gate";
const STEP_MS = 15 * 60_000;
const LOCK_SECONDS = 30 * 60;
const CAPTURE_LIMIT = 8 * 1024 * 1024;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const log = (line) => process.stderr.write(line + "\n");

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

export default report;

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
    const chunks = [];
    let size = 0;
    const timer = setTimeout(() => {
      problem ??= "timed out";
      stopGroup(child);
    }, timeout);
    child.stdout?.on("data", (chunk) => {
      size += chunk.length;
      if (size <= CAPTURE_LIMIT) chunks.push(chunk);
      else if (!problem) {
        problem = "captured output exceeded limit";
        stopGroup(child);
      }
    });
    child.once("error", (error) => { problem = error.code ?? "could not start"; });
    child.once("exit", () => stopGroup(child));
    child.once("close", (code, killed) => {
      clearTimeout(timer);
      active = null;
      done({
        problem: problem ?? (code === 0 ? null : killed ?? `exit ${code}`),
        ...(stdout === "pipe" ? { output: Buffer.concat(chunks).toString("utf8") } : {}),
      });
    });
  });
}

async function git(env, cwd, args, cleanup = false) {
  const how = await command("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd, env, cleanup, stdout: "pipe", timeout: 60_000,
  });
  if (how.problem) throw new Error(`git ${args[0]} failed (${how.problem})`);
  return how.output;
}

async function cleanStatus(env, tree, when, { cleanup = false, excludeKit = false } = {}) {
  const reason = `worktree is dirty ${when}`;
  if (!lstatSync(tree, { throwIfNoEntry: false })?.isDirectory()) {
    log(`${reason}: worktree directory was replaced or removed`);
    return reason;
  }
  const status = await git(env, tree, ["status", "--porcelain", "--ignored", "--untracked-files=all"], cleanup);
  // Even a verified kit cannot hide tracked changes or unignored files.
  const visible = excludeKit ? status.split("\n").filter((line) => !/^!! "?cli\/kit\//.test(line)).join("\n") : status;
  if (!visible.trimEnd()) return null;
  log(reason);
  log(visible.trimEnd());
  return reason;
}

async function worktree(run, env, label, sha, check) {
  const source = process.cwd();
  const tree = join(run, label);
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
    let built, result;
    try {
      const bundle = await step(run, label, tree, "npm", ["run", "bundle"], { folder: "cli" });
      if (!bundle.problem) built = builtKit(tree);
      result = await check(tree, bundle.problem);
    } finally {
      const changed = built && changedKitFiles(tree, built);
      for (const file of changed ?? []) log(`generated file changed: cli/kit/${file}`);
      dirty = await cleanStatus(env, tree, "after checks", { cleanup: true, excludeKit: changed?.length === 0 });
      if (changed?.length) dirty ??= "worktree is dirty after checks";
    }
    return { ...result, dirty };
  } finally {
    // A signal during git's checkout can arrive before git has returned success.
    const registered = added || (await git(env, source, ["worktree", "list", "--porcelain", "-z"], true))
      .split("\0").includes(`worktree ${tree}`);
    if (registered) {
      if (lstatSync(tree, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(tree);
      await git(env, source, ["worktree", "remove", "--force", "--", tree], true);
    }
  }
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

function suites(run, label, tree) {
  return runTestSuites(tree, (...args) => step(run, label, tree, ...args), label, log);
}

async function checkPlan(run, label, tree, bundleProblem) {
  const problems = bundleProblem ? ["bundle"] : [];
  for (const [name, file, args, folder] of [
    ["skills sync", "node", ["scripts/sync-skills.mjs", "--check"], "."],
    ...["bundle:check", "versions:check", "readme:check"].map((name) => [name, "npm", ["run", name], "cli"]),
  ]) {
    if ((await step(run, label, tree, file, args, { folder })).problem) problems.push(name);
  }
  const reports = await suites(run, label, tree);
  if (reports.length === 1) problems.push("no CLI test files");
  return { problems, reports };
}

async function runnerKey(run) {
  const env = commandEnv(privateDir(join(run, "runner")));
  const tools = [];
  for (const name of ["node", "npm"]) {
    const file = runnerPath(env, name);
    const resolved = realpathSync(file);
    const { problem, output } = await command(file, ["--version"], { cwd: run, env, stdout: "pipe", timeout: 60_000 });
    const version = output.trim();
    if (problem || !version) throw new Error(`could not identify ${name} runner (${problem ?? "empty version"})`);
    tools.push({ file, resolved, version });
  }
  return createHash("sha256").update(JSON.stringify([process.version, env.PATH, tools])).digest("hex");
}

async function mainReport(base, run, env, sha, runner) {
  const path = join(base, `main-v3-${runner}-${sha}.json`);
  if (existsSync(path)) {
    try {
      const cached = JSON.parse(readFileSync(path, "utf8"));
      if (Array.isArray(cached.problems) && Array.isArray(cached.reports) && cached.reports.length
          && !incompleteSuites(cached.reports).length) return cached;
      log("main comparison cache could not be read (invalid data)");
    } catch (error) {
      log(`main comparison cache could not be read (${error.code ?? "invalid data"})`);
    }
  }
  const { problems, reports, dirty } = await worktree(run, env, "main", sha,
    (tree, bundleProblem) => checkPlan(run, "main", tree, bundleProblem));
  if (dirty) throw new Error(`main ${dirty}`);
  const result = { problems, reports };
  if (!incompleteSuites(reports).length) {
    const next = join(run, "main-cache.json");
    writeFileSync(next, JSON.stringify(result) + "\n", { mode: 0o600 });
    renameSync(next, path);
  }
  return result;
}

async function compareMain(base, run, env, sha, runner, head) {
  try {
    const main = await mainReport(base, run, env, sha, runner);
    for (const name of new Set([...head.problems, ...main.problems])) {
      if (!head.problems.includes(name)) log(`${name}: fails on main only`);
      else log(`${name}: ${main.problems.includes(name) ? "also fails on main" : "new"}`);
    }
    return compareTests(head.reports, main.reports, log);
  } catch (error) {
    return `comparison incomplete: ${error.code ?? error.message}`;
  }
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
    const runner = await runnerKey(run);
    const gitEnv = commandEnv(privateDir(join(run, "git")));
    const result = await worktree(run, gitEnv, "head", sha,
      (tree, bundleProblem) => checkPlan(run, "head", tree, bundleProblem));
    if (result.dirty) throw new Error(result.dirty);
    const reasons = [];
    const comparison = await compareMain(base, run, gitEnv, main, runner, result);
    if (comparison) reasons.push(comparison);
    if (result.problems.length) reasons.push(`failed: ${result.problems.join(", ")}`);
    if (reasons.length) throw new Error(reasons.join("; "));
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
