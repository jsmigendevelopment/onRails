// PM placement from the private roster (#2108).
// stdin: a JSON array of { pm, account?, machine?, checkSlot? }. stdout: placements only.
import { spawnSync as probeGit } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

class PlacementError extends Error {}

/** @param {unknown} value */
const name = (value) => typeof value === "string" && value.length > 0 &&
  value.trim() === value && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value);

// Never include a row, a path or a JSON parser's excerpt in a diagnostic.
/**
 * @param {Buffer} bytes
 * @param {string} source
 * @param {string[]} fields
 */
function rows(bytes, source, fields) {
  const invalid = new PlacementError(`Check the ${source}. Use a JSON array with one entry per PM.`);
  let entries;
  try {
    entries = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw invalid;
  }
  if (!Array.isArray(entries)) throw invalid;
  const seen = new Set();
  for (const entry of entries) {
    if (!name(entry?.pm) || seen.has(entry.pm)) throw invalid;
    for (const [key, value] of Object.entries(entry)) {
      if (!fields.includes(key) || (key !== "priority" && !name(value))) throw invalid;
    }
    seen.add(entry.pm);
  }
  return entries;
}

// Check the actual home location independently of the caller's Git environment. A .git file
// may point to external metadata. Refuse it and nonempty metadata directories, even when incomplete.
/** @param {string} dir */
function inRepository(dir) {
  /** @param {string} path */
  const entry = (path) => lstatSync(path, { throwIfNoEntry: false });
  for (;;) {
    const dotGit = join(dir, ".git");
    const metadata = entry(dotGit);
    if (metadata && (!metadata.isDirectory() || readdirSync(dotGit).length > 0)) return true;
    if (entry(join(dir, "HEAD")) && entry(join(dir, "objects"))) return true;
    if (dirname(dir) === dir) return false;
    dir = dirname(dir);
  }
}

/** @param {string} root @param {string} dir */
function contains(root, dir) {
  if (!isAbsolute(root)) return true;
  const path = relative(realpathSync(root), dir);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/**
 * Check Git's effective root and every worktree registered with this repository.
 * @param {string} dir
 * @param {string} cwd
 * @param {NodeJS.ProcessEnv} env
 * @returns {"absent" | "unsafe" | "verified"}
 */
function checkWorktree(dir, cwd, env) {
  /** @param {string[]} args */
  const git = (args) => probeGit("git", args, {
    cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 5000,
    env: { ...env, LC_ALL: "C", GIT_DISCOVERY_ACROSS_FILESYSTEM: "1" },
  });
  const metadata = git(["rev-parse", "--absolute-git-dir"]);
  if (metadata.error || metadata.signal) return "unsafe";
  if (metadata.status !== 0) {
    const absent = metadata.status === 128 && metadata.stdout === "" &&
      metadata.stderr.replace(/\r?\n$/, "") === "fatal: not a git repository (or any of the parent directories): .git";
    return absent && !inRepository(cwd) ? "absent" : "unsafe";
  }
  const gitDir = metadata.stdout.replace(/\r?\n$/, "");
  if (metadata.stderr || !isAbsolute(gitDir)) return "unsafe";
  realpathSync(gitDir);

  // The same metadata can select a different effective root in each context.
  const top = git(["rev-parse", "--show-toplevel"]);
  if (top.error || top.status !== 0 || top.stderr || contains(top.stdout.replace(/\r?\n$/, ""), dir)) return "unsafe";
  const listed = git(["worktree", "list", "--porcelain", "-z"]);
  if (listed.error || listed.status !== 0 || listed.stderr) return "unsafe";
  const worktrees = listed.stdout.split("\0\0");
  if (worktrees.pop() !== "" || worktrees.length === 0) return "unsafe";
  for (const worktree of worktrees) {
    const [root] = worktree.split("\0", 1);
    if (!root.startsWith("worktree ") || contains(root.slice("worktree ".length), dir)) return "unsafe";
  }
  return "verified";
}

/** @param {string} dir */
function inAnyWorktree(dir) {
  const cwd = process.cwd();
  const { PATH, HOME, USERPROFILE, SystemRoot, XDG_CONFIG_HOME } = process.env;
  const env = { PATH, HOME, USERPROFILE, SystemRoot, XDG_CONFIG_HOME };
  const {
    GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR, GIT_IMPLICIT_WORK_TREE,
    GIT_CONFIG_GLOBAL, GIT_CONFIG_SYSTEM, GIT_CONFIG_NOSYSTEM, GIT_CONFIG_COUNT, GIT_CONFIG_PARAMETERS,
  } = process.env;
  // Inline config can change the root and carry unrelated values. Require a verifiable file-based context.
  if (GIT_CONFIG_PARAMETERS || (GIT_CONFIG_COUNT !== undefined && GIT_CONFIG_COUNT !== "0")) return true;
  const active = {
    ...env, GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR, GIT_IMPLICIT_WORK_TREE,
    GIT_CONFIG_GLOBAL, GIT_CONFIG_SYSTEM, GIT_CONFIG_NOSYSTEM,
  };
  try {
    // Resolve relative overrides from the caller. Also check the physical caller and script
    // checkouts, so overrides from one repository cannot hide a different repository.
    const scriptDir = dirname(realpathSync(fileURLToPath(import.meta.url)));
    let verified = false;
    for (const [context, settings] of /** @type {const} */ ([[cwd, active], [cwd, env], [scriptDir, env]])) {
      const result = checkWorktree(dir, context, settings);
      if (result === "unsafe") return true;
      if (result === "verified") verified = true;
    }
    return !verified;
  } catch {
    return true;
  }
}

function rosterBytes() {
  const location = new PlacementError("Keep ~/.onrails/pm-roster.json outside every Git repository, without links.");
  const home = homedir();
  if (!isAbsolute(home)) throw location;
  const dir = join(realpathSync(home), ".onrails");
  if (!lstatSync(dir).isDirectory() || inRepository(dir) || inAnyWorktree(dir)) throw location;
  const path = join(dir, "pm-roster.json");
  const file = lstatSync(path);
  if (!file.isFile() || file.nlink !== 1) throw location;

  // Check and read the same open file, refusing a replacement between the path check and open.
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (file.dev !== stat.dev || file.ino !== stat.ino || stat.nlink !== 1) throw location;
    if (process.platform !== "win32" && (stat.uid !== process.getuid?.() || (stat.mode & 0o177))) {
      throw new PlacementError("Own the private roster and run chmod 600 ~/.onrails/pm-roster.json.");
    }
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

function readRoster() {
  /** @type {Map<string, {account: string, channel: string, priority: number}>} */
  const roster = new Map();
  for (const row of rows(rosterBytes(), "roster", ["pm", "account", "channel", "priority"])) {
    if (!row.account || !row.channel || !Number.isSafeInteger(row.priority) || row.priority < 1) {
      throw new PlacementError("Each PM in the roster needs an account, channel and positive integer priority.");
    }
    roster.set(row.pm, row);
  }
  return roster;
}

/**
 * @param {{pm: string, account?: string, machine?: string, checkSlot?: string}[]} requests
 * @param {ReturnType<typeof readRoster>} roster
 */
function place(requests, roster) {
  const candidates = requests.map((request) => {
    const row = roster.get(request.pm);
    if (!row) throw new PlacementError("No roster entry for a requested PM.");
    if (request.account !== undefined && request.account !== row.account) {
      throw new PlacementError("The requested account is outside the PM's assignment.");
    }
    return { placement: { ...request, account: row.account, channel: row.channel }, priority: row.priority };
  });
  // Stable sort keeps request order for ties. A PM gets all requested resources or leaves them all free.
  candidates.sort((a, b) => a.priority - b.priority);
  const machines = new Set(), slots = new Set();
  const winners = [];
  for (const { placement } of candidates) {
    const { machine, checkSlot } = placement;
    if (machines.has(machine) || slots.has(checkSlot)) continue;
    if (machine) machines.add(machine);
    if (checkSlot) slots.add(checkSlot);
    winners.push(placement);
  }
  return winners;
}

try {
  const requests = rows(readFileSync(0), "requests", ["pm", "account", "machine", "checkSlot"]);
  process.stdout.write(JSON.stringify(place(requests, readRoster())) + "\n");
} catch (error) {
  console.error(error instanceof PlacementError ? error.message : "Check that ~/.onrails/pm-roster.json and standard input are readable.");
  process.exitCode = 1;
}
