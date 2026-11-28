#!/usr/bin/env node
// What each new AC test does on main (#750): run from a checkout that holds the head commit and the base.
//   node red-on-main.mjs --head <sha-or-ref> [--base <ref>] [--min-free-gb <n>]
// It finds the test files the head adds or changes (against the merge base) that carry new `AC-<n>-<k>` test titles,
// makes ONE detached worktree of the base under the caller's TMPDIR (never inside the repo), copies in only the head's
// added or changed test files, runs each new file with the Node test runner (`node --test`, never an install or `npm`),
// and prints one row per AC test:
//   red (assertion)                an assertion fails on the base: the behaviour is missing or wrong there
//   green on base                  the test passes on the base: a guard for kept behaviour
//   cannot-run (<why>)             the file it imports is missing on the base, or it failed with anything but an
//                                  assertion: red here only means "not written yet"
// The worktree is removed when the script ends, also after a failure or a signal. It removes only the folder it made.
// Exit 0: no row is cannot-run. 1: a row is cannot-run. 2: a usage, git or disk problem; nothing is copied when less
// than 3 GB is free where the worktree would go. --min-free-gb may only raise that floor.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { GREEN, RED, parseTap, verdict } from "./red-on-main-tap.mjs";

const MIN_FREE_GB = 3;
const GB = 1024 ** 3;
const SAFE_REF = /^(?!-)[\w./@^~-]+$/;
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|e2e|spec)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const RUNNABLE = /\.(?:test|spec)\.[cm]?[jt]s$/;
const AC_TITLE = /\b(?:test|it)(?:\.\w+)?\(\s*(["'`])(AC-\d+-\d+)\b/g;
const PREFIX = "red-on-main-";
const RUN_MS = 300_000;
// A command the head's tests start gets no tokens, and no git variable that could point it at another repo.
const UNSAFE_ENV = /TOKEN|SECRET|PASSWORD|API_KEY|^GIT_|^GH_|^GITHUB_/i;

class Fail extends Error {}

const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !UNSAFE_ENV.test(name)));

/** git with no hooks and no file-system monitor; stdout, or null when it exits non-zero (`last` holds why). */
function git(args, { cwd, buffer = false } = {}) {
  const r = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
    cwd, encoding: buffer ? "buffer" : "utf8", env: cleanEnv(), maxBuffer: 256 * 1024 * 1024,
  });
  git.last = String(r.stderr || r.error?.message || `exit ${r.status}`).trim();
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
const idsIn = (text) => [...text.matchAll(AC_TITLE)].map((m) => m[2]);

/** The head's added or changed files that are tests: [path, status] from `git diff --name-status -z`. */
function changedTests(top, mergeBase, headSha) {
  const parts = mustGit(["diff", "--no-renames", "--diff-filter=AM", "--name-status", "-z", mergeBase, headSha], { cwd: top }).split("\0");
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 2) if (TEST_FILE.test(parts[i + 1])) files.push({ path: parts[i + 1], status: parts[i] });
  return files;
}

/** The AC IDs a runnable test file adds: every one in the head's file that the merge base's file didn't have. */
function newIds({ path, status }, top, mergeBase, headSha) {
  if (!RUNNABLE.test(path)) return [];
  const had = status === "A" ? [] : idsIn(mustGit(["show", `${mergeBase}:${path}`], { cwd: top }));
  return [...new Set(idsIn(mustGit(["show", `${headSha}:${path}`], { cwd: top })))].filter((id) => !had.includes(id));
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

/** The one detached worktree of `baseSha`, after the disk check. */
function makeWorktree(top, baseSha, minFreeGb) {
  const root = realpathSync(tmpdir());
  if (root === top || inside(top, root)) throw new Fail(`the temp folder ${root} is inside the repository; set TMPDIR to a folder outside it`);
  const stat = statfsSync(root);
  const free = stat.bavail * stat.bsize;
  if (free < minFreeGb * GB) throw new Fail(`only ${(free / GB).toFixed(1)} GB is free in ${root}; at least ${minFreeGb} GB is needed. Nothing was copied.`);
  const container = mkdtempSync(join(root, PREFIX));
  made = { top, root, container, tree: join(container, "tree") };
  mustGit(["worktree", "add", "--detach", made.tree, baseSha], { cwd: top });
  return made.tree;
}

/** Copies the head's version of each file into the worktree. */
function copyIn(files, top, headSha, tree) {
  for (const { path } of files) {
    const dest = join(tree, ...path.split("/"));
    if (path.split("/").includes("..") || !inside(tree, dest)) throw new Fail(`${path} is outside the worktree`);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, mustGit(["cat-file", "blob", `${headSha}:${path}`], { cwd: top, buffer: true }));
  }
}

/**
 * Runs one test file with the Node test runner, from the nearest folder with a package.json. Returns its output and
 * the file's name as the runner reports it.
 */
function runFile(tree, path) {
  let cwd = dirname(join(tree, ...path.split("/")));
  while (cwd !== tree && !existsSync(join(cwd, "package.json"))) cwd = dirname(cwd);
  const file = relative(cwd, join(tree, ...path.split("/")));
  // Run from inside another test run (a reviewer's own `npm test`), node would report in the parent's format, so drop
  // its context and the colour switches that change the report.
  const env = { ...cleanEnv(), npm_config_ignore_scripts: "true", NODE_TEST_CONTEXT: undefined, FORCE_COLOR: undefined, NO_COLOR: undefined };
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=tap", file], { cwd, encoding: "utf8", env, timeout: RUN_MS, maxBuffer: 64 * 1024 * 1024 });
  return { file, output: `${r.stdout ?? ""}\n${r.stderr ?? ""}\n${r.error ? `# Error: ${r.error.message}` : ""}` };
}

const cell = (text) => text.replaceAll("|", "\\|").replaceAll("\n", " ");

function report(rows, headSha, baseSha, base) {
  const out = [`Head ${headSha.slice(0, 12)} against ${base} ${baseSha.slice(0, 12)}: ${rows.length} new AC test${rows.length === 1 ? "" : "s"}, run in one detached worktree of the base.`, ""];
  out.push("| AC | On main | Test file |", "| --- | --- | --- |");
  for (const row of rows) out.push(`| ${row.id} | ${cell(row.result)} | ${row.path} |`);
  const count = (pred) => rows.filter((r) => pred(r.result)).length;
  const cannot = count((r) => r.startsWith("cannot-run"));
  out.push("", `${count((r) => r === RED)} ${RED}, ${count((r) => r === GREEN)} ${GREEN}, ${cannot} cannot-run.`);
  if (cannot) out.push("A cannot-run row has not failed by assertion on main: it only shows the code under test is not written yet.");
  return { text: out.join("\n"), cannot };
}

function main(argv) {
  const opts = parseArgs(argv);
  const top = mustGit(["rev-parse", "--show-toplevel"]).trim();
  const headSha = commitOf(opts.head, top);
  const baseSha = commitOf(opts.base, top);
  const mergeBase = mustGit(["merge-base", baseSha, headSha], { cwd: top }).trim();
  const files = changedTests(top, mergeBase, headSha);
  const targets = files.map((f) => ({ ...f, ids: newIds(f, top, mergeBase, headSha) })).filter((f) => f.ids.length);
  if (!targets.length) {
    process.stdout.write(`Head ${headSha.slice(0, 12)} adds no AC test to a test file, so there is nothing to run on ${opts.base}.\n`);
    return 0;
  }
  const base = opts.base.replace(/^origin\//, "");
  const tree = makeWorktree(top, baseSha, opts.minFreeGb);
  copyIn(files, top, headSha, tree);
  const rows = [];
  for (const { path, ids } of targets) {
    const { file, output } = runFile(tree, path);
    // A file that fails to load, or ends the process, is reported as one failed "test" named for the file itself.
    const tests = parseTap(output).filter((t) => t.name !== file);
    for (const id of ids) {
      const result = verdict(id, tests, output, { tree, base });
      if (result) rows.push({ id, path, result });
    }
  }
  const { text, cannot } = report(rows, headSha, baseSha, base);
  process.stdout.write(`${text}\n`);
  return cannot ? 1 : 0;
}

process.on("exit", cleanup);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(130));
try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`red-on-main: ${error instanceof Fail ? error.message : error.stack}\n`);
  process.exitCode = 2;
} finally {
  cleanup();
}
