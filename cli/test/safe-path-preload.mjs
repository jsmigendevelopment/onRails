// #191: a test never runs the person's real claude or codex, which can sit next to Node (an npm global install).
// A PATH holds only the test's fakes, a copy of node and the system folders. A copy, never a symlink: Linux resolves
// a symlink for process.execPath, which leads back to Node's own folder.
// #197: `npm test` loads this file with `node --require` before anything else, in the test runner and in every test
// file's process, so a file that never imports helpers.mjs, and code that spawns while a file loads, run with the
// safe PATH too. `--require`, not `--import`: Node 22's runner skips `--import` in its own process, and that process
// makes the run's one copy of node. helpers.mjs imports this file, so a test file run alone gets it as well.
import { createHash } from "node:crypto";
import { accessSync, constants, copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { findCommand } from "../src/system.mjs";

/** Matches every casing of the PATH key (PATH, Path, path). */
export const PATH_KEY = /^path$/i;
// ONRAILS_TEST_SYSTEM_DIRS replaces the system folders, so a test can put a claude there (#197). They are checked
// like any other PATH entry. Only absolute folders: an empty or relative one is read from the folder each child runs
// in, which no check here can see, so it stops the run before any copy is made or any test runs.
const SYSTEM = systemDirs(process.env.ONRAILS_TEST_SYSTEM_DIRS);
const TOOLS = ["claude", "codex"].flatMap((name) => [name, `${name}.cmd`, `${name}.exe`]);
// The run's copy of node, named by the process that made it, so each process it starts uses it too (#197).
const SHARED = "ONRAILS_TEST_NODE";

function systemDirs(given) {
  if (given === undefined) return process.platform === "win32" ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32")] : ["/usr/bin", "/bin"];
  const dirs = given.split(delimiter);
  const bad = dirs.filter((dir) => !isAbsolute(dir));
  if (bad.length > 0) throw new Error(`ONRAILS_TEST_SYSTEM_DIRS takes only absolute folders, not ${bad.map((dir) => JSON.stringify(dir)).join(", ")}`);
  return dirs;
}

/** The real paths of this test's fakes, the only claude or codex a PATH may hold. */
export const fakes = new Set();

/**
 * Throws if a folder on any PATH key of env (PATH, Path, path) holds a claude or codex that isn't one of this test's
 * fakes. Relative entries are read from cwd, the child's working folder (this process's when not given). An empty item
 * (an empty PATH, `a::b`, a separator at either end) is the child's working folder too: checked there when cwd is
 * given, and a failure when it isn't. Returns env, so a hand-built env is checked where it's made.
 */
export function checkPath(env, cwd) {
  let empty;
  for (const [key, value] of Object.entries(env)) {
    if (!PATH_KEY.test(key) || typeof value !== "string") continue;
    for (const entry of value.split(delimiter)) {
      // Thrown after the loop, so a real claude on another key is the error a test sees first.
      if (entry === "" && cwd === undefined) {
        empty ??= key;
        continue;
      }
      for (const name of TOOLS) {
        const file = resolve(cwd ?? process.cwd(), entry, name);
        if (existsSync(file) && !fakes.has(realpathSync(file))) throw new Error(`${file} on the child's ${key} isn't one of this test's fakes`);
      }
    }
  }
  if (empty) throw new Error(`the child's ${empty} has an empty item, read as a working folder no one named: pass its cwd`);
  return env;
}

/** Names the folder of a child's fake gh, in the child's env. safeEnv() sets it (#1479). */
export const GH_FAKE = "ONRAILS_TEST_FAKE_GH";
/** The real paths of the gh files fakeGh() and fake() made in this process. */
export const ghFakes = new Set();
// Beside each, a file that holds its gh's hash, so another process knows it too (#1479).
const PROOF = ".onrails-fake-gh";
const hashOf = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

// Before the hash in a decoy's proof: a gh planted to be skipped, allowed on a PATH but never kept as a fake.
const DECOY = "decoy:";

/** Records the gh in a file as this test's fake, or as a decoy. */
export function recordGhFake(file, decoy = false) {
  if (!decoy) ghFakes.add(realpathSync(file));
  writeFileSync(join(dirname(file), PROOF), (decoy ? DECOY : "") + hashOf(file));
}

/** Throws if a PATH of env holds, under the run's temp folder, a gh that no helper made (#1479). */
export function checkProofs(env, cwd) {
  const temp = realpathSync(dirname(dirname(ownNode)));
  for (const [key, value] of Object.entries(env)) {
    if (!PATH_KEY.test(key) || typeof value !== "string") continue;
    for (const entry of value.split(delimiter)) {
      const file = resolve(cwd, entry, "gh");
      if (!existsSync(file) || !statSync(file).isFile() || relative(temp, realpathSync(dirname(file))).split(sep)[0] === "..") continue;
      if (!madeBy(file)) throw new Error(`${file} on the child's ${key} is a gh that no fake() or fakeGh() made`);
    }
  }
}

// What a helper made the gh at file: "fake", "decoy" or null. Judged where it really is, so a link to one is that one.
function madeBy(file) {
  const real = realpathSync.native(file);
  const proof = proofIn(dirname(real));
  if (proof === null) return null;
  const hash = hashOf(real);
  return proof === hash ? "fake" : proof === DECOY + hash ? "decoy" : null;
}

// With a proven fake on PATH, its first gh that isn't a decoy must be a fake: scripts skip a decoy (#1479).
function checkProvenFirst(key, value, cwd) {
  const found = value.split(delimiter).flatMap((entry) => {
    // Joined as text, so the system reads `link/..` as the child would.
    const file = `${isAbsolute(entry) ? entry : `${cwd}${sep}${entry || "."}`}${sep}gh`;
    return existsSync(file) && statSync(file).isFile() ? [{ entry, made: madeBy(file) }] : [];
  });
  const first = found.find(({ made }) => made !== "decoy");
  if (found.some(({ made }) => made === "fake") && first.made !== "fake") throw new Error(`${JSON.stringify(first.entry)} on the child's ${key} is ahead of the fake gh`);
}

// command-for.mjs skips a gh that is in the child's working folder, as written or by real path.
function holds(cwd, fakeDir) {
  const top = realpathSync(cwd);
  if (dirname(top) === top) return false;
  return [resolve(fakeDir), realpathSync(fakeDir), realpathSync(join(fakeDir, "gh"))].some((path) => {
    const rel = relative(top, path);
    return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  });
}

/**
 * Throws if another gh is ahead of a fake, found by proof or marker, or if cwd holds a marked fake: a script under test
 * would start another gh (#1468, #1479). With a marker, any relative entry counts as one. Returns env.
 */
export function checkFakeGh(env, cwd) {
  for (const [key, value] of Object.entries(env)) {
    if (PATH_KEY.test(key) && typeof value === "string") checkProvenFirst(key, value, cwd ?? process.cwd());
  }
  const fakeDir = env[GH_FAKE];
  if (!fakeDir) return env;
  const real = existsSync(fakeDir) ? realpathSync(fakeDir) : fakeDir;
  for (const [key, value] of Object.entries(env)) {
    if (!PATH_KEY.test(key) || typeof value !== "string") continue;
    const first = value.split(delimiter).find((entry) => !isAbsolute(entry) || existsSync(join(entry, "gh")));
    if (first === undefined) continue;
    if (!isAbsolute(first) || realpathSync(first) !== real) throw new Error(`${JSON.stringify(first)} on the child's ${key} is ahead of the fake gh`);
    if (cwd !== undefined && holds(cwd, first)) throw new Error(`the child's working folder ${cwd} holds the fake gh in ${first}, which would be skipped`);
  }
  return env;
}

const proofIn = (dir) => (existsSync(join(dir, PROOF)) ? readFileSync(join(dir, PROOF), "utf8") : null);

// Whether dir's gh can run and is the one its proof was written for.
function proven(dir) {
  const file = join(dir, "gh");
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile() && proofIn(dir) === hashOf(file);
  } catch {
    return false; // Missing or not executable.
  }
}

// A fake gh on the parent's PATH stays first on this process's, or the process would start the machine's own (#1479).
// Its proof file says it is one, whatever the marker says. The marker alone never makes a folder one.
function parentsFakes() {
  const marked = process.env[GH_FAKE];
  const entries = Object.entries(process.env).flatMap(([key, value]) => (PATH_KEY.test(key) ? value.split(delimiter) : []));
  return entries.filter((dir) => {
    if (!isAbsolute(dir) || ((proofIn(dir)?.startsWith(DECOY) ?? true) && resolve(dir) !== marked)) return false;
    if (proven(dir)) return true;
    throw new Error(`this test's fake gh is lost: ${dir} is on the PATH but holds no fake gh that can run`);
  });
}

// A new copy of node, with npm and npx next to it, removed when this process exits. npm's own scripts are found on
// the shell's PATH, so their `#!/usr/bin/env node` starts the copy (#182's real runs start npm). Never a folder of
// them: claude can sit there too.
function copyNode() {
  const dir = mkdtempSync(join(tmpdir(), "onrails-node-"));
  const file = join(dir, basename(process.execPath));
  copyFileSync(process.execPath, file);
  const npm = process.platform === "win32" ? [] : ["npm", "npx"].map((name) => [name, findCommand(name)]).filter(([, found]) => found);
  for (const [name, found] of npm) symlinkSync(realpathSync(found), join(dir, name));
  const remove = () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  process.on("exit", remove);
  return { file, dir, remove };
}

const shared = process.env[SHARED];
const made = shared && existsSync(shared) ? null : copyNode();

/** This run's copy of node: the one the process that started this one made, or this process's own. */
export const ownNode = made?.file ?? shared;

/**
 * Removes the copy this process made, if it made one. A test file run alone that throws while it loads ends with no
 * `exit` event on Node 22 (exit code 7), so helpers.mjs calls this from that throw's monitor (#229).
 */
export const removeOwnNode = () => made?.remove();

/** A safe PATH: the given folders of fakes, then the copy of node (with npm and npx), then the system folders. */
export function safePath(...dirs) {
  return checkPath({ PATH: [...dirs, dirname(ownNode), ...SYSTEM].join(delimiter) }).PATH;
}

// This process's own PATH is safe too, so code it runs in-process (doctor's probes) and a child that inherits the env
// never find the real tools. A throw here ends the process before any `after()` runs; the `exit` handler copyNode()
// set still runs then, and removes the copy (#197, AC-197-2).
const path = safePath(...parentsFakes());
for (const name of Object.keys(process.env).filter((key) => PATH_KEY.test(key))) delete process.env[name];
process.env.PATH = path;
process.env[SHARED] = ownNode;
