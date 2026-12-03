#!/usr/bin/env node
import { closeSync, constants, lstatSync, mkdtempSync, openSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gateEnv, runCommand } from "./gate-process.mjs";
import { readBaseline, runTests } from "./gate-tests.mjs";
import { check as checkStop } from "./stop-switch.mjs";

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SYSTEM_TEMP = "/var/tmp";
const LOCK_SECONDS = 30 * 60;
const PERSON_ASKED = "--person-asked";
const log = (line) => process.stderr.write(line + "\n");
const inspect = (path) => lstatSync(path, { throwIfNoEntry: false });

function gateParent() {
  const requested = resolve(process.env.ONRAILS_GATE_DIR ?? SYSTEM_TEMP);
  const parent = realpathSync(requested);
  for (const root of ["/tmp", join(homedir(), ".cache")]) {
    const forbidden = inspect(root) ? realpathSync(root) : root;
    if ([requested, parent].some((path) => [root, forbidden].some((dir) => path === dir || path.startsWith(dir + sep)))) {
      throw new Error("gate parent must be outside /tmp and the caller's home cache");
    }
  }
  const info = inspect(parent);
  if (!info?.isDirectory() || ((info.mode & 0o022) && !(info.mode & 0o1000))) {
    throw new Error("gate parent must be a directory protected from writes by other users");
  }
  return { parent, info };
}

function git(args, options) {
  return runCommand("git", [
    "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.quotePath=true", ...args,
  ], { timeout: 60_000, ...options });
}

async function requireGit(args, options) {
  const result = await git(args, options);
  if (result.problem) throw new Error(`git ${args[0]} failed (${result.problem})`);
}

async function requireClean(cwd, env, when, { abort, ignoreBundle = false, ignored = false } = {}) {
  if (!inspect(cwd)?.isDirectory()) throw new Error(`worktree is dirty ${when}: its directory was removed or replaced`);
  let dirty = false;
  await requireGit(["status", "--porcelain=v1", "--untracked-files=all", "--no-renames", ...(ignored ? ["--ignored"] : [])], {
    cwd, env, abort, onLine(line) {
      // cli/kit is the ignored, disposable output of the required bundle step.
      if (ignoreBundle && /^!! "?cli\/kit\//.test(line)) return;
      dirty = true;
      log(line);
    },
  });
  if (dirty) throw new Error(`worktree is dirty ${when}`);
}

async function requireHead(cwd, sha, env, abort) {
  let actual;
  await requireGit(["rev-parse", "HEAD"], { cwd, env, abort, onLine: (line) => { actual = line; } });
  if (actual !== sha) throw new Error("checkout resolved to a different commit");
}

async function checkout(run, source, sha, env, abort) {
  const repo = join(run, "repo"), tree = join(run, "checkout");
  await requireGit(["init", "--quiet", "--bare", `--object-format=${sha.length === 40 ? "sha1" : "sha256"}`, repo],
    { cwd: run, env, abort });
  // Git metadata and objects are private too. Fetching the exact object over the local transport also works for unreferenced PR heads.
  await requireGit(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", source, sha], { cwd: repo, env, abort });
  await requireGit(["worktree", "add", "--quiet", "--detach", "--", tree, sha], { cwd: repo, env, abort });
  await requireHead(tree, sha, env, abort);
  await requireClean(tree, env, "before checks", { abort, ignored: true });
  await requireGit(["clean", "-ffdx"], { cwd: tree, env, abort });
  await requireClean(tree, env, "before checks", { abort, ignored: true });
  return tree;
}

async function check(tree, run, sha, gitEnvironment, baseline, abort) {
  let steps = 0;
  const step = (name, file, args, folder = ".", onLine) => {
    const cwd = join(tree, folder);
    if (!inspect(tree)?.isDirectory() || !inspect(cwd)?.isDirectory()) {
      throw new Error(`check directory was removed or replaced: ${folder}`);
    }
    log(`[${name}] ${file} ${args.join(" ")}`);
    return runCommand(file, args, { cwd, env: gateEnv(join(run, `step-${++steps}`), { checks: true }), abort, onLine });
  };
  let bundled = false;
  try {
    const bundle = await step("bundle", "npm", ["run", "bundle"], "cli");
    if (bundle.problem) throw new Error(`bundle failed (${bundle.problem})`);
    bundled = true;
    const problems = await runTests(tree, step, baseline, log);
    for (const [name, file, args, folder] of [
      ["skills sync", "node", ["scripts/sync-skills.mjs", "--check"], "."],
      ...["bundle:check", "versions:check", "readme:check"].map((name) => [name, "npm", ["run", name], "cli"]),
    ]) {
      const result = await step(name, file, args, folder);
      if (result.problem) problems.push(`${name} failed (${result.problem})`);
    }
    if (problems.length) throw new Error(problems.join(", "));
  } finally {
    if (!abort.aborted) {
      if (!inspect(tree)?.isDirectory() || !inspect(join(tree, ".git"))?.isFile()) {
        throw new Error("worktree is dirty after checks: the checkout or its .git file was removed or replaced");
      }
      const ignoreBundle = bundled && inspect(join(tree, "cli"))?.isDirectory() && inspect(join(tree, "cli/kit"))?.isDirectory();
      await requireClean(tree, gitEnvironment, "after checks", { abort, ignoreBundle, ignored: true });
      await requireHead(tree, sha, gitEnvironment, abort);
    }
  }
}

/** Thrown when the stop switch says stop. main prints GATE STOPPED for it, never GATE FAIL or GATE PASS. */
class GateStopped extends Error {}

/**
 * The stop check (#1345), run before the lock, again once the lock is held, and again before GATE PASS, so a stop set
 * while the gate waits or runs still wins. --person-asked lifts the Loop switch only; the marker has no override.
 */
function requireRunning(personAsked, announce = false) {
  const stop = checkStop(process.cwd()); // The checkout the gate runs from, the same one it fetches the head from.
  if (!stop.stopped) return;
  if (!(personAsked && stop.kind === "loop")) throw new GateStopped(stop.reason);
  if (announce) log(`${stop.reason}: running because the person asked (${PERSON_ASKED}).`);
}

async function gate(sha, lockDirectory, abort, personAsked) {
  const { parent, info } = gateParent();
  const source = process.cwd(), env = gateEnv(), baseline = readBaseline();
  // flock on a stable system directory holds a machine-wide lock without creating a lock file.
  const lock = openSync(lockDirectory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  let run;
  try {
    log("Waiting for gate lock");
    const held = await runCommand("flock", ["-x", "-w", String(LOCK_SECONDS), "3"], {
      env, fd: lock, abort, timeout: (LOCK_SECONDS + 1) * 1000,
    });
    if (held.problem) throw new Error(`could not acquire gate lock (${held.problem})`);
    log("Acquired gate lock");
    requireRunning(personAsked); // The lock may have waited up to 30 minutes: no checkout for a stop set meanwhile.
    await requireClean(source, env, "before checkout", { abort });
    run = mkdtempSync(join(parent, "onrails-gate-"));
    const isolated = gateEnv(join(run, "git"));
    const tree = await checkout(run, source, sha, isolated, abort);
    await check(tree, run, sha, isolated, baseline, abort);
    requireRunning(personAsked); // A stop set during the run: no GATE PASS.
  } finally {
    try {
      if (run) {
        const now = inspect(parent);
        if (!now?.isDirectory() || now.ino !== info.ino || now.dev !== info.dev || realpathSync(parent) !== parent) {
          throw new Error("gate parent changed during the run");
        }
        // Removing the private run also removes its Git metadata. rm removes links themselves.
        rmSync(run, { recursive: true, force: true });
      }
    } finally {
      closeSync(lock);
    }
  }
}

/** Run the gate and print its final verdict. Tests pass a separate lock directory for nested runs. */
export async function main([sha, ...args], { lockDirectory = SYSTEM_TEMP } = {}) {
  const valid = SHA.test(sha);
  const personAsked = args.includes(PERSON_ASKED);
  const extra = args.filter((arg) => arg !== PERSON_ASKED);
  const controller = new AbortController();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  const interrupt = (name) => controller.abort(new Error(`interrupted by ${name}`));
  for (const name of signals) process.on(name, interrupt);
  let reason, stopped;
  try {
    if (!valid || extra.length) throw new Error("usage: gate.mjs <sha>");
    requireRunning(personAsked, true); // Before the lock and the checkout.
    process.umask(0o022);
    await gate(sha, lockDirectory, controller.signal, personAsked);
  } catch (error) {
    if (error instanceof GateStopped) stopped = error.message;
    else reason = error.message;
  } finally {
    for (const name of signals) process.removeListener(name, interrupt);
  }
  if (stopped !== undefined) {
    process.stdout.write(`GATE STOPPED ${sha} ${stopped.replace(/[\r\n]/g, " ")}\n`);
    return 3;
  }
  reason = controller.signal.reason?.message ?? reason;
  process.stdout.write(reason ? `GATE FAIL ${valid ? sha : "-"} ${reason.replace(/[\r\n]/g, " ")}\n` : `GATE PASS ${sha}\n`);
  return reason ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
