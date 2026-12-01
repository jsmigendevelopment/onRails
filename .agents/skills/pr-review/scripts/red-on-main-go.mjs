// Go reads its own test syntax and overlays one proof-bearing source file per check.
import { lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { COPY_GREEN } from "./red-on-main-plan.mjs";
import { runNode } from "./red-on-main-process.mjs";
import { GREEN, cannotRun } from "./red-on-main-tap.mjs";

const GO_TEST_FILE = /_test\.go$/;
const GO_BLOB_BYTES = 64 * 1024 * 1024;
const RUNNER = fileURLToPath(new URL("./red-on-main-go-run.mjs", import.meta.url));
let goScratch;
const printable = (text) => text.replaceAll("\r", " ").replaceAll("\n", " ");
const unparsed = (path, reason) => ({ path, checks: [{ id: "Go", reason }] });

class GoBlobLimit extends Error {
  constructor(path, limit) {
    super(`git cat-file: ENOBUFS: Go discovery exceeds the ${limit}-byte total blob limit`);
    this.path = path;
  }
}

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

function fileInputs(files, { git, mergeBase, headSha }, scratch, limit) {
  const inputs = [];
  let remaining = limit;
  const readBlob = (sha, path) => {
    const tree = git(["--literal-pathspecs", "ls-tree", "-l", "-z", sha, "--", path]);
    const blob = /^100(?:644|755) blob (\S+) +(\d+)\t/.exec(tree);
    if (!blob) return null;
    const size = Number(blob[2]);
    // Check the object size before cat-file allocates a buffer for its contents.
    if (size > remaining) throw new GoBlobLimit(path, limit);
    remaining -= size;
    return git(["cat-file", "blob", blob[1]], { buffer: true });
  };
  const store = (source) => {
    if (!source) return null;
    const path = join(scratch, `source-${inputs.length}.txt`);
    writeFileSync(path, source);
    return inputs.push(path) - 1;
  };
  for (const file of files) {
    if (file.reason) continue;
    try {
      file.source = readBlob(headSha, file.path);
      file.head = store(file.source);
      file.base = file.status === "A" ? null : store(readBlob(mergeBase, file.path));
    } catch (error) {
      if (error instanceof GoBlobLimit) throw error;
      file.reason = printable(error.message);
    }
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
    ...entry, id, key: JSON.stringify([id, entry.name, entry.literal, Boolean(entry.reason)]),
  })));
  const counts = new Map();
  for (const { key } of checks(old.entries)) counts.set(key, (counts.get(key) ?? 0) + 1);
  return { path, source, checks: checks(current.entries).filter(({ key, computed }) => {
    if (computed) return true; // The merge-base name cannot establish which test a computed expression names.
    const left = counts.get(key) ?? 0;
    if (left) counts.set(key, left - 1);
    return left === 0;
  }) };
}

/** Discover checks by parsing head and merge-base blobs with the standard Go parser in scratch space. */
export async function planGo(context, root, checkTemp, { goBlobBytes } = {}) {
  const limit = Number.isSafeInteger(goBlobBytes) && goBlobBytes >= 0 ? Math.min(goBlobBytes, GO_BLOB_BYTES) : GO_BLOB_BYTES;
  let files;
  try {
    files = changedGo(context);
    if (!files.length) return [];
    checkTemp();
    return await withGoScratch(root, "parse", async (scratch) => {
      const inputs = fileInputs(files, context, scratch, limit);
      const manifest = join(scratch, "inputs.json");
      writeFileSync(manifest, JSON.stringify(inputs));
      const scan = inputs.length ? await worker(scratch, scratch, "discover", manifest) : { parsed: [] };
      return files.map((file) => scan.error && !file.reason ? unparsed(file.path, scan.error) : entryChecks(file, scan.parsed))
        .filter(({ checks }) => checks.length > 0);
    });
  } catch (error) {
    if (error instanceof GoBlobLimit) return [unparsed(error.path, error.message)];
    return (files?.length ? files : [{ path: "(Go discovery)" }])
      .map(({ path, reason }) => unparsed(path, reason ?? printable(error.message)));
  }
}

async function withGoScratch(root, purpose, run) {
  const dir = goScratch = mkdtempSync(join(root, `red-on-main-go-${purpose}-`));
  try {
    return await run(dir);
  } finally {
    cleanGoScratch();
  }
}

/** Remove the active Go scratch folder even when the parent exits on a signal. */
export function cleanGoScratch() {
  if (!goScratch) return;
  const dir = goScratch;
  goScratch = undefined;
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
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

function cloneBase(scratch, { git, top, baseSha }) {
  const tree = join(scratch, "tree");
  const home = join(scratch, "home");
  mkdirSync(tree);
  mkdirSync(home);
  const options = { cwd: tree, home };
  // Fetch the local base and its ancestors into fresh metadata with no remote, alternates or hardlinks.
  git(["init", "--quiet", "--template="], options);
  // Keep the reviewer's Git trust settings for the source, which may itself be a linked worktree.
  git(["fetch", "--no-tags", "--no-auto-gc", "--no-write-fetch-head", "--no-recurse-submodules", "--", top, baseSha],
    { cwd: tree, localOnly: true });
  git(["checkout", "--quiet", "--detach", baseSha], options);
  return { tree, home };
}

async function runGoCheck(target, check, context, notes, copied) {
  const { path, source } = target;
  const { id, name, reason } = check;
  if (reason) return cannotRun(reason);
  try {
    context.checkTemp();
    return await withGoScratch(context.root, "check", async (scratch) => {
      const { tree, home } = cloneBase(scratch, context);
      const original = destination(tree, path);
      const dest = join(tree, ...path.split("/"));
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, source);
      if (original && !copied.has(path)) {
        notes.push(`${printable(path)}: the head's Go test file ran against main's other files. Its own changes may carry a fix.`);
        copied.add(path);
      }
      const run = await worker(tree, home, "test", tree, path, name);
      if (run.detail) notes.push(`${id} ${printable(name)}: ${printable(run.detail)}`);
      return run.error ? cannotRun(run.error) : run.result === GREEN && original ? COPY_GREEN : run.result;
    });
  } catch (error) {
    return cannotRun(printable(error.message));
  }
}

/** Add Go verdicts with a disposable base repository per runnable check. */
export async function goRows(targets, context, notes) {
  const rows = [];
  const copied = new Set();
  for (const target of targets) {
    for (const check of target.checks) {
      const result = await runGoCheck(target, check, context, notes, copied);
      if (check.line && result.startsWith("cannot-run")) {
        notes.push(`${printable(target.path)}:${check.line}:${check.column}: ${check.id}${check.name ? ` ${printable(check.name)}` : ""}`);
      }
      rows.push({ id: check.id, path: printable(target.path).replaceAll("|", "\\|"), result });
    }
  }
  return rows;
}
