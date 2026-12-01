// Go reads its own test syntax and overlays one proof-bearing source file per check.
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { COPY_GREEN } from "./red-on-main-plan.mjs";
import { runNode } from "./red-on-main-process.mjs";
import { GREEN, cannotRun } from "./red-on-main-tap.mjs";

const GO_TEST_FILE = /_test\.go$/;
const RUNNER = fileURLToPath(new URL("./red-on-main-go-run.mjs", import.meta.url));
let parseScratch;
const printable = (text) => text.replaceAll("\r", " ").replaceAll("\n", " ");
const unparsed = (path, reason) => ({ path, checks: [{ id: "Go", reason }] });

/** Read changed Go files independently of the JavaScript file list and its Git decoding rules. */
function changedGo({ git, mergeBase, headSha }) {
  const raw = git(["diff", "--no-renames", "--diff-filter=AMT", "--name-status", "-z", mergeBase, headSha], { buffer: true });
  const files = [];
  for (let i = 0; i < raw.length;) {
    const statusEnd = raw.indexOf(0, i);
    const pathEnd = raw.indexOf(0, statusEnd + 1);
    const bytes = raw.subarray(statusEnd + 1, pathEnd);
    const path = bytes.toString("utf8");
    if (GO_TEST_FILE.test(path)) {
      const status = raw.toString("utf8", i, statusEnd);
      const reason = Buffer.from(path).equals(bytes) ? undefined : "Git path is not valid UTF-8";
      files.push({ path, status, reason });
    }
    i = pathEnd + 1;
  }
  return files;
}

function readBlob(git, sha, path) {
  const mode = git(["--literal-pathspecs", "ls-tree", "-z", sha, "--", path]);
  return /^100(?:644|755) blob /.test(mode) ? git(["cat-file", "blob", `${sha}:${path}`], { buffer: true }) : null;
}

async function worker(cwd, home, ...args) {
  const { code, stdout, output } = await runNode(cwd, [RUNNER, ...args], home);
  if (code !== 0 || !stdout) {
    return { error: output.trim().split("\n").at(-1) || "Go runner did not complete" };
  }
  try {
    return JSON.parse(stdout);
  } catch (error) {
    return { error: `invalid Go runner output: ${error.message}` };
  }
}

function fileInputs(files, git, mergeBase, headSha, scratch) {
  const inputs = [];
  const store = (source) => {
    if (!source) return null;
    const path = join(scratch, `source-${inputs.length}.txt`);
    inputs.push(path);
    writeFileSync(path, source);
    return inputs.length - 1;
  };
  for (const file of files) {
    if (file.reason) continue;
    file.source = readBlob(git, headSha, file.path);
    file.head = store(file.source);
    file.base = file.status === "A" ? null : store(readBlob(git, mergeBase, file.path));
  }
  return inputs;
}

function entryChecks(file, parsed) {
  const { path, head, base, source } = file;
  if (file.reason) return unparsed(path, file.reason);
  if (head === null) return unparsed(path, "head Go test is not a regular file");
  const old = base === null ? {} : parsed[base];
  const current = parsed[head];
  const failure = old.error ?? current.error;
  if (failure) return unparsed(path, `could not parse Go test: ${failure.replace(/^.*source-\d+\.txt:/, "")}`);
  const checks = (entries) => (entries ?? []).flatMap(({ ids, ...entry }) => [...new Set(ids ?? [])].map((id) => ({
    ...entry, id, key: JSON.stringify([id, entry.name, entry.literal]),
  })));
  const counts = new Map();
  for (const { key } of checks(old.entries)) counts.set(key, (counts.get(key) ?? 0) + 1);
  return { path, source, checks: checks(current.entries).filter(({ key }) => {
    const left = counts.get(key) ?? 0;
    if (left) counts.set(key, left - 1);
    return left === 0;
  }) };
}

/** Discover checks by parsing head and merge-base blobs with the standard Go parser in scratch space. */
export async function planGo(context, root, checkTemp) {
  const files = changedGo(context);
  if (!files.length) return [];
  checkTemp();
  const scratch = parseScratch = mkdtempSync(join(root, "red-on-main-go-parse-"));
  try {
    const inputs = fileInputs(files, context.git, context.mergeBase, context.headSha, scratch);
    const manifest = join(scratch, "inputs.json");
    writeFileSync(manifest, JSON.stringify(inputs));
    const scan = inputs.length ? await worker(scratch, scratch, "discover", manifest) : { parsed: [] };
    return files.map((file) => scan.error && !file.reason ? unparsed(file.path, scan.error) : entryChecks(file, scan.parsed))
      .filter(({ checks }) => checks.length > 0);
  } finally {
    cleanGoScratch();
  }
}

/** Remove the parser's scratch folder even when the parent exits on a signal. */
export function cleanGoScratch() {
  if (!parseScratch) return;
  rmSync(parseScratch, { recursive: true, force: true, maxRetries: 3 });
  parseScratch = undefined;
}

function destination(tree, path) {
  let at = tree;
  if (process.platform === "win32" && path.includes("\\")) throw new Error("Go test path contains a Windows path separator");
  const parts = path.split("/");
  for (const [i, part] of parts.entries()) {
    at = join(at, part);
    const rel = relative(tree, at);
    if (rel === ".." || rel.startsWith(`..${sep}`) || rel === "" || isAbsolute(rel)) throw new Error("Go test path escapes the worktree");
    const stat = lstatSync(at, { throwIfNoEntry: false });
    if (!stat) return false;
    if (stat.isSymbolicLink()) throw new Error(`Go overlay goes through a symlink at ${rel} on the base`);
    if (!(i === parts.length - 1 ? stat.isFile() : stat.isDirectory())) {
      throw new Error(`Go overlay would require a type change at ${rel} on the base`);
    }
  }
  return true;
}

async function runGoCheck(target, check, { git, tree, home, baseSha, notes, copied, worktreeLink }) {
  const { path, source } = target;
  const { id, name, reason } = check;
  let dir;
  try {
    if (realpathSync(git(["rev-parse", "--show-toplevel"], { cwd: tree }).trim()) !== realpathSync(tree) ||
      !readFileSync(join(tree, ".git")).equals(worktreeLink)) {
      return cannotRun("Go check changed the base worktree's Git link");
    }
    git(["reset", "--hard", baseSha], { cwd: tree });
    git(["clean", "-ffdx"], { cwd: tree });
    const original = destination(tree, path);
    if (reason) return cannotRun(reason);
    const dest = join(tree, ...path.split("/"));
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, source);
    if (original && !copied.has(path)) {
      notes.push(`${printable(path)}: the head's Go test file ran against main's other files. Its own changes may carry a fix.`);
      copied.add(path);
    }
    dir = mkdtempSync(join(home, "go-check-"));
    const run = await worker(tree, dir, "test", tree, path, name);
    if (run.detail) notes.push(`${id} ${printable(name)}: ${printable(run.detail)}`);
    return run.error ? cannotRun(run.error) : run.result === GREEN && original ? COPY_GREEN : run.result;
  } catch (error) {
    return cannotRun(printable(error.message));
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Add Go verdicts using only its own base worktree. */
export async function goRows(targets, context, notes) {
  const rows = [];
  const copied = new Set();
  const worktreeLink = context && readFileSync(join(context.tree, ".git"));
  for (const target of targets) {
    for (const check of target.checks) {
      const result = context && check.line
        ? await runGoCheck(target, check, { ...context, notes, copied, worktreeLink })
        : cannotRun(check.reason);
      if (check.line && result.startsWith("cannot-run")) {
        notes.push(`${printable(target.path)}:${check.line}:${check.column}: ${check.id}${check.name ? ` ${printable(check.name)}` : ""}`);
      }
      rows.push({ id: check.id, path: printable(target.path).replaceAll("|", "\\|"), result });
    }
  }
  return rows;
}
