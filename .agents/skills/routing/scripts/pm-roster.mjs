// PM placement from the private roster (#2108).
// stdin: a JSON array of { pm, account?, machine?, checkSlot? }. stdout: placements only.
import { spawnSync as probeGit } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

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

// Ask Git from the caller's directory so relative Git paths keep their meaning.
// Only Git's ordinary "no repository found" result permits placement without an active worktree.
/** @param {string} dir */
function inActiveWorktree(dir) {
  const git = probeGit("git", ["rev-parse", "--show-toplevel"], {
    stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 5000,
    env: { ...process.env, LC_ALL: "C", GIT_DISCOVERY_ACROSS_FILESYSTEM: "1" },
  });
  if (git.error || git.signal) return true;
  if (git.status !== 0) {
    const absent = git.status === 128 && git.stdout === "" &&
      git.stderr.replace(/\r?\n$/, "") === "fatal: not a git repository (or any of the parent directories): .git";
    return !absent || inRepository(process.cwd());
  }
  const top = git.stdout.replace(/\n$/, "");
  if (!isAbsolute(top)) return true;
  const path = relative(realpathSync(top), dir);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function rosterBytes() {
  const location = new PlacementError("Keep ~/.onrails/pm-roster.json outside every Git repository, without links.");
  const home = homedir();
  if (!isAbsolute(home)) throw location;
  const dir = join(realpathSync(home), ".onrails");
  if (!lstatSync(dir).isDirectory() || inRepository(dir) || inActiveWorktree(dir)) throw location;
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
