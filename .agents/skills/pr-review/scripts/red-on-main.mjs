#!/usr/bin/env node
// What each new AC test does on main (#750): run from a checkout that holds the head commit and the base.
//   node red-on-main.mjs --head <sha-or-ref> [--base <ref>] [--min-free-gb <n>]
// It finds AC tests in files the head adds or changes against the merge base. JavaScript runs in one detached
// worktree of the base, bundled with `node cli/scripts/bundle.mjs` when present. It overlays new test files and
// changed files with new AC tests, and runs the targets with `node --test`. Go parses changed _test.go files,
// then overlays each runnable check's test file in a disposable copy of the base repository with fresh Git metadata.
// Both use the caller's TMPDIR and a temporary HOME, with no package install. The report lists each check and
// notes which version of each test file ran:
//   red (assertion)                an assertion fails on the base: the behaviour is missing or wrong there
//   green on base                  the test passes on the base: a guard for kept behaviour
//   cannot-run (<why>)             the file it imports is missing on the base, or it failed with anything but an
//                                  assertion, or it is skipped or todo: red here only means "not written yet"
//   not run (vitest: ...)          a Vitest test of a stack pack: it needs the pack's install and its own runner
// Temporary worktrees and repositories are cleaned up on exit, also after a failure or a signal (SIGINT, SIGTERM
// or SIGHUP kill the running test, clean up, print no table and exit 130, 143 or 129).
// It writes only under TMPDIR, which it requires: unset, empty, `/`, a missing folder or a folder whose real path is the
// filesystem root is refused (exit 2), never replaced by the shared /tmp.
// Exit 0: no row is cannot-run (a Vitest row is not one). 1: a row is cannot-run. 2: a usage, git or disk problem;
// nothing is copied when less than 3 GB is free where the worktree would go. --min-free-gb may only raise that floor.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, statfsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, parse, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { NOT_RUN, TEST_FILE, plan, report } from "./red-on-main-plan.mjs";
import { cleanEnv, runNode, stopRunning } from "./red-on-main-process.mjs";
import { cleanGoScratch, goRows, planGo } from "./red-on-main-go.mjs";
import { GREEN, parseTap, verdict } from "./red-on-main-tap.mjs";

const MIN_FREE_GB = 3;
const GB = 1024 ** 3;
const SAFE_REF = /^(?!-)[\w./@^~-]+$/;
const PREFIX = "red-on-main-";
const SIGNALS = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };

class Fail extends Error {}

/** git with no hooks and no file-system monitor; stdout, or null when it exits non-zero (`last` holds why). */
function git(args, { cwd, buffer = false, home, localOnly = false } = {}) {
  const env = cleanEnv();
  if (home) Object.assign(env, {
    HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"),
    GIT_CONFIG_NOSYSTEM: "1",
  });
  if (localOnly) env.GIT_ALLOW_PROTOCOL = "file";
  const r = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
    cwd, encoding: buffer ? "buffer" : "utf8", env, maxBuffer: 256 * 1024 * 1024,
  });
  git.last = String(r.error?.code === "ENOBUFS" ? r.error.message : r.stderr || r.error?.message || `exit ${r.status}`).trim();
  return r.status === 0 ? r.stdout : null;
}

/** git, or a Fail that names the command. */
function mustGit(args, options) {
  const out = git(args, options);
  if (out === null) throw new Fail(`git ${args[0]}: ${git.last}`);
  return out;
}

function parseArgs(argv) {
  const opts = { base: "origin/main", head: null, minFreeGb: MIN_FREE_GB };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[++i];
    if (flag === "--head") opts.head = value;
    else if (flag === "--base") opts.base = value;
    else if (flag === "--min-free-gb") opts.minFreeGb = Number(value);
    else throw new Fail(`unknown argument ${flag}`);
  }
  if (!opts.head || !SAFE_REF.test(opts.head) || !SAFE_REF.test(opts.base ?? "")) throw new Fail("usage: red-on-main.mjs --head <sha> [--base <ref>] [--min-free-gb <n>]");
  if (!(opts.minFreeGb >= MIN_FREE_GB)) throw new Fail(`--min-free-gb must be a number of ${MIN_FREE_GB} or more: the floor can be raised, never lowered`);
  return opts;
}

const commitOf = (ref, cwd) => mustGit(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd }).trim();

/** The head's added or changed files that are tests: [path, status] from `git diff --name-status -z`. */
function changedTests(top, mergeBase, headSha) {
  const parts = mustGit(["diff", "--no-renames", "--diff-filter=AM", "--name-status", "-z", mergeBase, headSha], { cwd: top }).split("\0");
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 2) if (TEST_FILE.test(parts[i + 1])) files.push({ path: parts[i + 1], status: parts[i] });
  return files;
}

/** Whether `path` is below `root`, by path alone. */
const inside = (root, path) => {
  const rel = relative(root, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
};

// The one folder this run made, so cleanup removes that and nothing else.
let made = null;

/** Removes the worktree and its folder, once. Only a folder this run built under the temp root, named by this script. */
function cleanup() {
  const mine = made;
  made = null;
  if (!mine) return;
  if (!inside(mine.root, mine.container) || !basename(mine.container).startsWith(PREFIX) || dirname(mine.container) !== mine.root) {
    process.stderr.write(`red-on-main: not removing ${mine.container}: it is not a folder this script made\n`);
    return;
  }
  if (git(["worktree", "remove", "--force", mine.tree], { cwd: mine.top }) === null) process.stderr.write(`red-on-main: git worktree remove: ${git.last}\n`);
  rmSync(mine.container, { recursive: true, force: true, maxRetries: 3 });
  git(["worktree", "prune"], { cwd: mine.top });
}

/**
 * The real path of the folder in TMPDIR, or a Fail. TMPDIR must be set, because the OS fallback is the shared /tmp, and
 * must name an existing folder that is not the filesystem root.
 */
function tempRoot() {
  const raw = process.platform === "win32" ? tmpdir() : process.env.TMPDIR;
  if (!raw) throw new Fail("TMPDIR is not set or is empty. Set it to a folder you own, outside the repository; this script never falls back to the shared /tmp.");
  let root;
  try {
    root = realpathSync(raw);
    if (!statSync(root).isDirectory()) throw new Error("not a folder");
  } catch {
    throw new Fail(`TMPDIR is ${raw}, which is not a folder that exists. Make it, or set TMPDIR to a folder you own.`);
  }
  if (root === parse(root).root) throw new Fail(`TMPDIR is ${raw}, the filesystem root. Set it to a folder you own, not the root.`);
  return root;
}

function checkTemp(top, minFreeGb, root) {
  if (root === top || inside(top, root)) throw new Fail(`the temp folder ${root} is inside the repository; set TMPDIR to a folder outside it`);
  const stat = statfsSync(root);
  const free = stat.bavail * stat.bsize;
  if (free < minFreeGb * GB) throw new Fail(`only ${(free / GB).toFixed(1)} GB is free in ${root}; at least ${minFreeGb} GB is needed. Nothing was copied.`);
}

/** A detached worktree of `baseSha`, after the disk check. */
function makeWorktree(top, baseSha, minFreeGb, root) {
  checkTemp(top, minFreeGb, root);
  const container = mkdtempSync(join(root, PREFIX));
  made = { top, root, container, tree: join(container, "tree"), home: join(container, "home") };
  mkdirSync(made.home);
  mustGit(["worktree", "add", "--detach", made.tree, baseSha], { cwd: top });
  return made.tree;
}

/** Refuses a path whose folders or file are a symlink in the worktree (the base may hold one), so a copy never lands outside it. */
function refuseSymlinks(tree, path) {
  let at = tree;
  for (const part of path.split("/")) {
    at = join(at, part);
    let stat;
    try {
      stat = lstatSync(at);
    } catch (error) {
      if (error.code === "ENOENT") return; // nothing here, so nothing below it either
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Fail(`${path} goes through a symlink (${relative(tree, at)}) on the base, so it was not copied`);
  }
}

/** Copies the head's version of each path into the worktree. */
function copyIn(paths, top, headSha, tree) {
  for (const path of paths) {
    const dest = join(tree, ...path.split("/"));
    if (path.split("/").includes("..") || !inside(tree, dest)) throw new Fail(`${path} is outside the worktree`);
    refuseSymlinks(tree, path);
    const blob = mustGit(["cat-file", "blob", `${headSha}:${path}`], { cwd: top, buffer: true });
    try {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, blob);
    } catch (error) {
      throw new Fail(`could not copy ${path} into the worktree: ${error.code ?? error.message}`);
    }
  }
}

/** Runs one test file with the Node test runner, from the nearest folder with a package.json; the file's name as the runner reports it comes back too. */
async function runFile(tree, path, home) {
  let cwd = dirname(join(tree, ...path.split("/")));
  while (cwd !== tree && !existsSync(join(cwd, "package.json"))) cwd = dirname(cwd);
  const file = relative(cwd, join(tree, ...path.split("/")));
  const { output } = await runNode(cwd, ["--test", "--test-reporter=tap", file], home);
  return { file, output };
}

/**
 * Bundles the base with its own script and node alone, as `npm run bundle` does, so a test that reads the bundled kit
 * (cli/kit) finds main's. Returns the note for the report, or null when the base has no such script.
 */
async function bundleBase(tree, home, base) {
  const script = join(tree, "cli", "scripts", "bundle.mjs");
  if (!existsSync(script)) return null;
  const { code, output } = await runNode(tree, [script], home);
  if (code === 0) return `${base} was bundled first (node cli/scripts/bundle.mjs), so a test that reads cli/kit can run.`;
  const why = output.split("\n").map((line) => line.trim()).find(Boolean) ?? "no output";
  return `bundling ${base} failed (exit ${code ?? "none"}): ${why.slice(0, 120)}. A test that reads cli/kit may be cannot-run.`;
}

/** One row per new AC test of a file that ran in the worktree. */
async function runTarget({ path, caveat, ids }, tree, base) {
  const { file, output } = await runFile(tree, path, made.home);
  // A file that fails to load, or ends the process, is reported as one failed "test" named for the file itself.
  const tests = parseTap(output).filter((t) => t.name !== file);
  const rows = [];
  for (const id of ids) {
    let result = verdict(id, tests, output, { tree, base });
    // The head's copy of a file main has holds the head's own changes to it, which may be the fix; a helper ran as main has it.
    if (result === GREEN && caveat) result = caveat;
    if (result) rows.push({ id, path, result });
  }
  return rows;
}

async function main(argv, goBlobBytes) {
  const opts = parseArgs(argv);
  const root = tempRoot();
  const top = mustGit(["rev-parse", "--show-toplevel"]).trim();
  const headSha = commitOf(opts.head, top);
  const baseSha = commitOf(opts.base, top);
  const mergeBase = mustGit(["merge-base", baseSha, headSha], { cwd: top }).trim();
  const show = (side, path) => mustGit(["show", `${side === "head" ? headSha : mergeBase}:${path}`], { cwd: top });
  const { copy, targets, notes } = plan(changedTests(top, mergeBase, headSha), show);
  const goGit = (args, options) => mustGit(args, { cwd: top, ...options });
  const checkGoTemp = () => checkTemp(top, opts.minFreeGb, root);
  const go = await planGo({ git: goGit, headSha, mergeBase }, root, checkGoTemp, { goBlobBytes });
  if (!targets.length && !go.length) {
    process.stdout.write(`Head ${headSha.slice(0, 12)} adds no AC test to a test file, so there is nothing to run on ${opts.base}.\n`);
    return 0;
  }
  const base = opts.base.replace(/^origin\//, "");
  const rows = targets.filter((t) => t.vitest).flatMap((t) => t.ids.map((id) => ({ id, path: t.path, result: NOT_RUN })));
  const runnable = targets.filter((t) => !t.vitest);
  if (runnable.length) {
    const tree = makeWorktree(top, baseSha, opts.minFreeGb, root);
    const bundled = await bundleBase(tree, made.home, base);
    if (bundled) notes.push(bundled);
    copyIn(copy, top, headSha, tree);
    for (const target of runnable) rows.push(...(await runTarget(target, tree, base)));
  }
  const runnableGo = go.some(({ checks }) => checks.some(({ reason }) => !reason));
  if (go.length) {
    if (runnableGo) cleanup();
    rows.push(...await goRows(go, { git: goGit, top, baseSha, root, checkTemp: checkGoTemp }, notes));
  }
  const { text, cannot } = report(rows, notes, { headSha, baseSha, base });
  let output = text;
  if (go.length) {
    if (runnableGo) {
      const setup = runnable.length ? "one JavaScript worktree and a disposable base repository per Go check" : "a disposable base repository per Go check";
      output = output.replace("run in one detached worktree of the base.", `run using ${setup}.`);
    } else if (!runnable.length) {
      output = output.replace(", run in one detached worktree of the base.", ".");
    }
    output = output.replace("it only shows the code under test is not written yet.", "the row gives the reason a result could not be verified.");
  }
  process.stdout.write(`${output}\n`);
  return cannot ? 1 : 0;
}

/** Run one review with the CLI arguments and an optional internal Go discovery limit. */
export async function runReview(argv, { goBlobBytes } = {}) {
  try {
    return await main(argv, goBlobBytes);
  } catch (error) {
    process.stderr.write(`red-on-main: ${error instanceof Fail ? error.message : error.stack}\n`);
    return 2;
  } finally {
    cleanup();
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  process.on("exit", cleanGoScratch);
  process.on("exit", cleanup);
  // A signal stops the running test (and what it started), removes the worktree and exits without a table.
  for (const [signal, number] of Object.entries(SIGNALS)) {
    process.on(signal, () => {
      stopRunning();
      cleanup();
      process.exit(128 + number);
    });
  }
  process.exitCode = await runReview(process.argv.slice(2));
}
