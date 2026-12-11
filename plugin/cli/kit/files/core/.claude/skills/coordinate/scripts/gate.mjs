#!/usr/bin/env node
import { closeSync, constants, lstatSync, mkdtempSync, openSync, realpathSync, rmSync } from "node:fs";
import { homedir, loadavg } from "node:os";
import { join, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { gateEnv, runCommand } from "./gate-process.mjs";
import { readBaseline, runTests } from "./gate-tests.mjs";
import { check as checkStop } from "./stop-switch.mjs";

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SYSTEM_TEMP = "/var/tmp";
const LOCK_SECONDS = 30 * 60;
const QUIET_SECONDS = 30 * 60; // #1257: how long the gate waits for the machine to go quiet; coordinate step 6.1 says it.
const QUIET_POLL_MS = 15_000;
const PERSON_ASKED = "--person-asked";
const CALLER = "--caller"; // #1627: the coordinator that started a detached gate.
const USAGE = `usage: gate.mjs <sha> [${PERSON_ASKED}] [${CALLER} <pid>]`;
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
  let bundled = false, cleared = 0;
  try {
    const bundle = await step("bundle", "npm", ["run", "bundle"], "cli");
    if (bundle.problem) throw new Error(`bundle failed (${bundle.problem})`);
    bundled = true;
    const onCleared = (files) => { cleared = files.length; };
    const problems = await runTests(tree, step, baseline, log, { folder: run, onCleared });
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
  return cleared;
}

// A loop job (#1257): a claude or codex process, or a test run (node --test, npm or pnpm test or check).
const AGENT = /^(claude|codex)(\.exe|\.c?js|\.mjs)?$/i;
const TEST_RUN = /(?:^|\s)--test(?:\s|$)|(?:^|[\s/])p?npm(?:\s+run)?\s+(?:test|check)\b/;
const program = (token) => token.replace(/"/g, "").split("/").pop();
const agentOf = (args) => args.split(/\s+/).slice(0, 2).map(program).find((name) => AGENT.test(name));

/**
 * The loop jobs among `rows` ({ pid, ppid, args }), as "<pid> <kind>": a kind, never the command line, which may hold
 * a prompt or a path. The gate's own ancestors (the coordinator that runs it) and descendants never count. Nor do a
 * listed `caller` and its ancestors: a detached gate's parent is PID 1, so it names the coordinator that started it
 * (#1627). The caller's descendants still count, since a test run or builder it started keeps the machine busy.
 */
export function loopJobs(rows, self = process.pid, caller) {
  const parent = new Map(rows.map((row) => [row.pid, row.ppid]));
  const chain = (pid) => {
    const seen = [];
    for (let at = pid; at && !seen.includes(at); at = parent.get(at)) seen.push(at);
    return seen;
  };
  const ancestors = [...chain(self), ...(caller && parent.has(caller) ? chain(caller) : [])];
  return rows.filter((row) => !ancestors.includes(row.pid) && !chain(row.pid).includes(self))
    .flatMap(({ pid, args }) => {
      const agent = agentOf(args);
      return agent ? [`${pid} ${agent}`] : TEST_RUN.test(args) ? [`${pid} test run`] : [];
    });
}

/** This user's processes as { pid, ppid, args }, or null when ps can't list them. */
export async function processRows(abort) {
  const rows = [];
  const listed = await runCommand("ps", ["-o", "pid=,ppid=,args=", "-u", String(process.getuid())], {
    env: gateEnv(), abort, timeout: 30_000, onLine(line) {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      if (match) rows.push({ pid: Number(match[1]), ppid: Number(match[2]), args: match[3] });
    },
  });
  return listed.problem || !rows.length ? null : rows;
}

/** Thrown when other loop jobs still run when the quiet wait ends. main prints GATE NOT QUIET, never GATE FAIL. */
class GateNotQuiet extends Error {}

/**
 * #1257: a full gate runs on a quiet machine. Logs the load average and each loop job it finds, waits up to `seconds`
 * for them to end, and throws GateNotQuiet if any still runs, or if the processes can't be listed.
 */
export async function requireQuiet({ rows = processRows, caller, list, seconds = QUIET_SECONDS, pollMs = QUIET_POLL_MS } = {}, abort) {
  let told = false;
  list ??= async (signal) => {
    const all = await rows(signal);
    if (all && caller && !told && !all.some((row) => row.pid === caller)) {
      told = true; // Fails closed: a caller that isn't running leaves nothing out.
      log(`Caller ${caller} isn't running, so the gate leaves nothing out for it.`);
    }
    return all && loopJobs(all, process.pid, caller);
  };
  log(`Load average at start: ${loadavg().map((n) => n.toFixed(2)).join(" ")}`);
  const deadline = Date.now() + seconds * 1000;
  let shown = "";
  for (;;) {
    const jobs = await list(abort);
    if (!jobs) throw new GateNotQuiet("machine not quiet: its processes can't be listed");
    if (!jobs.length) return log("No other loop job is running.");
    const now = jobs.join(", ");
    if (now !== shown) log(`Loop jobs running: ${(shown = now)}. Waiting up to ${seconds} s for them to end.`);
    if (Date.now() >= deadline) throw new GateNotQuiet(`machine not quiet: ${jobs.length} loop jobs (${now})`);
    await sleep(Math.max(0, Math.min(pollMs, deadline - Date.now())), undefined, { signal: abort });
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

async function gate(sha, lockDirectory, abort, personAsked, quiet, caller) {
  const { parent, info } = gateParent();
  const source = process.cwd(), env = gateEnv(), baseline = readBaseline();
  // flock on a stable system directory holds a machine-wide lock without creating a lock file.
  const lock = openSync(lockDirectory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  let run, cleared;
  try {
    log("Waiting for gate lock");
    const held = await runCommand("flock", ["-x", "-w", String(LOCK_SECONDS), "3"], {
      env, fd: lock, abort, timeout: (LOCK_SECONDS + 1) * 1000,
    });
    if (held.problem) throw new Error(`could not acquire gate lock (${held.problem})`);
    log("Acquired gate lock");
    requireRunning(personAsked); // The lock may have waited up to 30 minutes: no checkout for a stop set meanwhile.
    await requireQuiet({ ...quiet, caller }, abort); // While it holds the lock, the loop starts no new job here (step 6.1).
    requireRunning(personAsked);
    await requireClean(source, env, "before checkout", { abort });
    run = mkdtempSync(join(parent, "onrails-gate-"));
    const isolated = gateEnv(join(run, "git"));
    const tree = await checkout(run, source, sha, isolated, abort);
    cleared = await check(tree, run, sha, isolated, baseline, abort);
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
  return cleared;
}

/**
 * Run the gate and print its final verdict. Tests pass a separate lock directory for nested runs, and `quiet`
 * ({ rows, list, seconds, pollMs }) in place of the machine's own process rows, job list and wait. A `--caller` that
 * isn't a decimal pid above 1 prints the usage and exits 2, with no verdict.
 */
export async function main([sha, ...args], { lockDirectory = SYSTEM_TEMP, quiet } = {}) {
  const valid = SHA.test(sha);
  const personAsked = args.includes(PERSON_ASKED);
  const at = args.indexOf(CALLER), given = at < 0 ? undefined : args[at + 1];
  const caller = given === undefined ? undefined : /^[1-9]\d{0,9}$/.test(given) ? Number(given) : NaN;
  if (at >= 0 && !(caller > 1 && args.lastIndexOf(CALLER) === at)) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const extra = args.filter((arg, i) => arg !== PERSON_ASKED && !(at >= 0 && (i === at || i === at + 1)));
  const controller = new AbortController();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  const interrupt = (name) => controller.abort(new Error(`interrupted by ${name}`));
  for (const name of signals) process.on(name, interrupt);
  let reason, stopped, busy, cleared;
  try {
    if (!valid || extra.length) throw new Error("usage: gate.mjs <sha>");
    requireRunning(personAsked, true); // Before the lock and the checkout.
    process.umask(0o022);
    cleared = await gate(sha, lockDirectory, controller.signal, personAsked, quiet, caller);
  } catch (error) {
    if (error instanceof GateStopped) stopped = error.message;
    else if (error instanceof GateNotQuiet && !controller.signal.aborted) busy = error.message;
    else reason = error.message;
  } finally {
    for (const name of signals) process.removeListener(name, interrupt);
  }
  if (stopped !== undefined) {
    process.stdout.write(`GATE STOPPED ${sha} ${stopped.replace(/[\r\n]/g, " ")}\n`);
    return 3;
  }
  if (busy !== undefined) {
    // A busy machine says nothing about the head: no GATE FAIL, so no Checks: fail (#1257).
    process.stdout.write(`GATE NOT QUIET ${sha} ${busy.replace(/[\r\n]/g, " ")}\n`);
    return 3;
  }
  reason = controller.signal.reason?.message ?? reason;
  // #1727: a pass that cleared timing files alone says so, so 6.1.4's record gets "rerun": true.
  if (!reason && cleared) process.stdout.write(`rerun: true (cleared ${cleared} timing files alone)\n`);
  process.stdout.write(reason ? `GATE FAIL ${valid ? sha : "-"} ${reason.replace(/[\r\n]/g, " ")}\n` : `GATE PASS ${sha}\n`);
  return reason ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
