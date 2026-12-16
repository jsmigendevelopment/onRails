// Where the process registry (procs.mjs) keeps its records, and how it writes them safely.
//   <repo's main checkout>/.onrails/procs.json   for a repo: every worktree shares it, and the folder ignores itself
//   ~/.onrails/procs.json                        outside a repo (~/.ai-dev-workflow while only the old name exists)
//   ~/.onrails/procs-index.json                  each repo registry ever written, so npx onrails ps finds them all
// A registry git tracks (or that git can't answer for), another user owns or can write, or a symlink for its
// folder, its file or its logs, is never read or written: a branch or another account must not be able to hand
// the registry its records. Its folder and logs folder must be this user's too, and nobody else may write them
// (only ~/.onrails may be group-writable). The file is checked and read through one open file, so what is read
// is what passed, and so is the index. A repo registry must also be its repo's own, in a repo this user owns
// whose root only this user can write (docs/decisions.md row 69). On Windows the owner and who may write come from
// the ACL. Its records count only when the file holds its own inode, which update() writes into it: a patch, an
// unpacked archive or a copy is a new file, so its records read as none (#174, row 106). Inode numbers are reused, so
// the mark is a filter, not a proof: each record still needs a live process with the same start time. Every folder
// on the way to the one that holds .onrails (the repo root, or the home folder), and each symlink on the way, must be
// this user's or root's, nobody else may write it (sticky folders aside), and on Linux getfacl shows its ACLs (#231);
// on Windows its ACL says no other account may rename or replace what is in it, every ACL read in one start (#248).
// No dependencies. The master copy is scripts/procs-store.mjs in the kit; sync-skills.mjs copies it next to procs.mjs.
import { randomBytes } from "node:crypto";
import { appendFileSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { above, aclProblem, forgetAcls, linkOnWay, macProblem, pathProblem, readAcls, winAboveProblem } from "./procs-path.mjs";

const readText = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const IGNORE = "*\n";
const INIT_IGNORE = "/trust.local.json\n"; // The bytes cli/src/init.mjs writes in a fresh project.
// Never through a symlink, and never waiting on a FIFO. Windows has neither flag; there the name checks stand alone.
const READ = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const MAX_BYTES = 1 << 20; // far more than any registry or index holds

/** ~/.onrails, or ~/.ai-dev-workflow (its name before the rename) while only that one exists. */
export function homeDir(home = homedir()) {
  const now = join(home, ".onrails"), old = join(home, ".ai-dev-workflow");
  return !existsSync(now) && existsSync(old) ? old : now;
}

export const homeRegistry = (sys) => join(homeDir(sys.home), "procs.json");
const indexPath = (sys) => join(homeDir(sys.home), "procs-index.json");

// Each git answer, and each Windows ACL (procs-path.mjs), once per command: the session-end hook has 3 seconds
// for every registry in the index. The watcher runs for hours, so it forgets them before each pass: a branch
// checked out since may track the registry.
const answers = new WeakMap();
/** Forgets git's and the ACL reader's answers, so the next check asks again. procs.mjs calls it once per command, the watcher once per pass. */
export const askAgain = (sys) => { if (sys.git) answers.delete(sys.git); forgetAcls(sys); };
function remembered(fn, key, ask) {
  const memo = answers.get(fn) ?? new Map();
  answers.set(fn, memo);
  if (!memo.has(key)) memo.set(key, ask());
  return memo.get(key);
}
const git = (sys, dir, args, options) => remembered(sys.git, [dir, ...args].join("\0"), () => sys.git(dir, args, options));

/** The registry for a folder: its repo's main checkout, so worktrees share one, else the home one. */
export function registryPath(sys, dir) {
  const common = git(sys, dir, ["rev-parse", "--git-common-dir"]);
  if (!common) return homeRegistry(sys);
  const abs = resolve(dir, common);
  return join(basename(abs) === ".git" ? dirname(abs) : abs, ".onrails", "procs.json");
}

// What's at a path without following a symlink: "missing", "link", "dir", "file" or "other".
function kind(path) {
  try {
    const s = lstatSync(path);
    return s.isSymbolicLink() ? "link" : s.isDirectory() ? "dir" : s.isFile() ? "file" : "other";
  } catch (error) {
    if (error.code === "ENOENT") return "missing";
    throw error;
  }
}

// Why a file or folder's stat s can't be trusted, or null: another user's, or it has one of the write bits
// (the group's and others' by default), which chmod clears. Windows has no POSIX owner or mode bits: its ACL is read.
function ownerProblem(sys, s, path, chmod, bits = 0o022) {
  if (sys.platform === "win32") return aclProblem(sys, path);
  if (!Number.isInteger(sys.uid)) return "this user's id can't be read, so the registry's owner can't be checked";
  if (s.uid !== sys.uid) return `${path} belongs to another user`;
  if (s.mode & bits) return `${path} can be written by other users: run chmod ${chmod} ${path}, which keeps what's in it`;
  return null;
}

// A folder the registry reads from or writes into: missing, or a real folder of this user's, right where its
// name says, that nobody else can write. shared: ~/.onrails, which other kit files share, may be group-writable,
// never world-writable (docs/decisions.md row 67), and then only with no ACL: a named entry may write through the
// group bits, its mask (#231). With them off, no entry can write, so the ACL isn't asked.
function folderProblem(sys, dir, shared = false) {
  const k = kind(dir);
  if (k === "missing") return null;
  if (k !== "dir") return `${dir} is a symlink or not a folder`;
  if (sys.platform !== "win32" && realpathSync(dir) !== join(realpathSync(dirname(dir)), basename(dir))) return `${dir} isn't the folder its name says`;
  const acl = macProblem(sys, dir);
  if (acl) return acl;
  if (!shared) return ownerProblem(sys, lstatSync(dir), dir, "700");
  const s = lstatSync(dir), why = ownerProblem(sys, s, dir, "o-w", 0o002);
  if (why || sys.platform === "win32" || !(s.mode & 0o020) || sys.acl?.(dir) === false) return why;
  return `the group can write ${dir}, and it has an ACL, or whether it has one can't be told: run chmod g-w ${dir}`;
}

// The repo root holds the name .onrails, so whoever can write it can put any folder there. Others never; the group
// only with the sticky bit, or when it is this user's own group with no one else in it and the root has no ACL:
// with one, the group bits are its mask, so a named user may write too (docs/decisions.md row 69). On Windows, its ACL.
function rootProblem(sys, root) {
  if (sys.platform === "win32") return aclProblem(sys, root);
  const s = lstatSync(root);
  if (s.uid !== sys.uid) return `the repo at ${root} belongs to another user`;
  if (s.mode & 0o002) return `others can write the repo at ${root}: run chmod o-w ${root}`;
  return s.mode & 0o1000 ? null : groupProblem(sys, s, root, `the group can write the repo at ${root}`);
}

/**
 * Why the group can write path (s its lstat), or null: no group write bit, or this user's own group with no one else
 * in it and no ACL. why opens the message. Preflight asks it of the folders it runs from (#232), so the rule is one.
 */
export function groupProblem(sys, s, path, why) {
  if (!(s.mode & 0o020)) return null;
  const fix = `run chmod g-w ${path}`;
  if (s.gid !== sys.gid) return `${why}, and it isn't this user's alone: ${fix}`;
  if (sys.acl?.(path) !== false) return `${why}, and it has an ACL, or whether it has one can't be told: ${fix}`;
  return sys.privateGroup?.(s.gid) === true ? null : `${why}, and it isn't this user's alone: ${fix}`;
}

const folders = (sys, path) => folderProblem(sys, dirname(path), path === homeRegistry(sys)) ?? folderProblem(sys, join(dirname(path), "logs"));

/**
 * Why a registry can't be trusted, or null. A symlink; a folder or file another user owns or can write; a repo registry
 * that isn't where registryPath puts it, in a repo this user owns; or a file git tracks (it came with a branch). A git
 * error counts as untrusted, never as untracked. The file is checked again, through the open file, when it is read.
 */
export function untrusted(sys, path) {
  readAcls(sys, aclPaths(sys, path));
  const why = holderProblem(sys, dirname(dirname(path)), path === homeRegistry(sys)) ?? folders(sys, path);
  if (why) return why;
  const k = kind(path);
  if (!["missing", "file"].includes(k)) return `${path} is a symlink or the wrong kind of file`;
  return (k === "file" ? ownerProblem(sys, lstatSync(path), path, "600") : null) ?? gitProblem(sys, path);
}

// The home registry may sit outside any repo. Any other must be its repo's own, in a repo this user owns.
function gitProblem(sys, path) {
  const dir = dirname(path), root = dirname(dir), home = path === homeRegistry(sys);
  const inRepo = kind(root) === "dir" && git(sys, root, ["rev-parse", "--git-common-dir"]) !== null;
  if (!inRepo) return home ? null : `${path} isn't in a git repo`;
  if (!home && registryPath(sys, root) !== path) return `${path} isn't its repo's registry`;
  const why = home ? null : rootProblem(sys, root);
  if (why) return why;
  const tracked = trackedEntries(sys, root, basename(dir));
  if (tracked === null) return `git ls-files failed in ${root}, so it can't tell whether a branch wrote its .onrails folder`;
  if (!tracked || isInitIgnore(sys, root, dir, tracked)) return null;
  return `git tracks files in ${dir}, so a branch could have written them`;
}

const trackedEntries = (sys, root, name) => git(sys, root, ["ls-files", "--stage", "--full-name", "-z", "--", name], { icasePaths: true, raw: true });

function isInitIgnore(sys, root, dir, tracked) {
  if (basename(dir) !== ".onrails") return false;
  const entry = /^100644 ([0-9a-f]{40}|[0-9a-f]{64}) 0\t\.onrails\/\.gitignore\0$/.exec(tracked);
  if (entry?.[0] !== tracked) return false;
  const file = join(dir, ".gitignore");
  if (kind(file) !== "file" || !initBytes(sys, root, entry[1], readChecked(sys, file, false, false).text)) return false;
  // Match HEAD across the whole folder so a staged deletion cannot hide another committed entry.
  if (git(sys, root, ["diff-index", "--cached", "--quiet", "--no-ext-diff", "--ignore-submodules=none", "HEAD", "--", ".onrails"], { icasePaths: true, noReplaceObjects: true }) !== "") return false;
  return git(sys, root, ["cat-file", "blob", entry[1]], { raw: true, noReplaceObjects: true }) === INIT_IGNORE;
}

// init's bytes, or the same with CRLF line endings when git wrote them itself: a Windows clone with core.autocrlf (#1025).
// Then no filter may apply, so the check never runs a command a branch's .gitattributes names; git must see no change
// against the index; and git's own checkout of the blob must be these exact bytes, since git diff also calls a hand-written
// CRLF copy unchanged under core.autocrlf=input or a text attribute, where git writes LF.
function initBytes(sys, root, blob, text) {
  if (text === INIT_IGNORE) return true;
  if (text !== INIT_IGNORE.replaceAll("\n", "\r\n")) return false;
  const path = ".onrails/.gitignore", options = { noReplaceObjects: true };
  if (git(sys, root, ["check-attr", "filter", "--", path], options) !== `${path}: filter: unspecified`) return false;
  if (git(sys, root, ["diff", "--quiet", "--no-ext-diff", "--no-textconv", "--", path], options) !== "") return false;
  return git(sys, root, ["cat-file", "--filters", `--path=${path}`, blob], { ...options, raw: true }) === text;
}

// The folder that holds .onrails and every folder on the way to it (procs-path.mjs, #231). On Windows the home
// folder's ACL, or the folders above a repo root (#248); the repo root's own ACL is read in gitProblem.
const holderProblem = (sys, holder, home) => (sys.platform !== "win32" ? pathProblem(sys, holder, home, groupProblem)
  : home ? aclProblem(sys, holder, true) : winAboveProblem(sys, holder));

// Every path whose ACL a registry's checks read on Windows or macOS, so one reader start answers them all (#248, #249).
function aclPaths(sys, path) {
  const dir = dirname(path), holder = dirname(dir), home = path === homeRegistry(sys);
  return [...(home && sys.platform === "win32" ? [] : above(holder)), holder, dir, join(dir, "logs"), path, ...(home ? [indexPath(sys)] : [])];
}

// Opens a file once, checks what was opened (a regular file of this user's that nobody else can write, and not
// huge) and reads that same file. The name is never opened twice: it could point somewhere else by the second time.
// { text, inode } (text null when it is missing) or { why }. groupOk: a file only the group can write is still read,
// and its text comes with the why. owner false: not checked, so the text is never trusted (peek, below).
function readChecked(sys, path, groupOk = false, owner = true) {
  let fd;
  try { fd = openSync(path, READ); } catch (error) {
    return error.code === "ENOENT" ? { text: null } : { why: `${path} can't be opened as a plain file (${error.code})` };
  }
  try {
    const s = fstatSync(fd);
    const shape = !s.isFile() ? `${path} isn't a regular file` : s.size > MAX_BYTES ? `${path} is over ${MAX_BYTES} bytes` : null;
    if (shape) return { why: shape };
    const why = owner ? ownerProblem(sys, s, path, "600") : null;
    const read = !why || (groupOk && !ownerProblem(sys, s, path, "600", 0o002));
    return read ? { why, text: readFileSync(fd, "utf8"), inode: String(fstatSync(fd, { bigint: true }).ino) } : { why };
  } finally { closeSync(fd); }
}

// The index's entries, and why it can't be trusted, if so. An untrusted one lists nothing, and the next write
// replaces it; each repo still finds its own registry. kept: one only the group can write, as main wrote it under
// a 002 umask before #156, still gives its entries, so the write that fixes it keeps them (docs/decisions.md row 70).
function readIndex(sys, kept = false) {
  const path = indexPath(sys);
  const folderWhy = holderProblem(sys, dirname(dirname(path)), true) ?? folderProblem(sys, dirname(path), true);
  if (folderWhy) return { list: [], why: folderWhy };
  const { text, why } = readChecked(sys, path, kept);
  return { list: listOf(text), why };
}
// Not JSON: the same as no index.
const listOf = (text) => { try { const l = JSON.parse(text ?? "{}").registries; return Array.isArray(l) ? l.filter((p) => typeof p === "string") : []; } catch { return []; } };
// The index's list, read unchecked only to know which ACLs to ask for at once (#248). Never trusted, so only a registry path on
// a local drive with no link on the way: nothing another account wrote makes Windows look up a UNC or device path, or
// follow a link off the machine, first (#267). Tests pass path.win32.
const peek = (sys) => listOf(readChecked(sys, indexPath(sys), false, false).text).filter((p) => localRegistry(p) && !linkOnWay(sys, p));
export const localRegistry = (p, { isAbsolute: abs, resolve: res, sep: s } = { isAbsolute, resolve, sep }) => abs(p) && res(p) === p && p.endsWith(`${s}.onrails${s}procs.json`) && (s === "/" ? !p.startsWith("//") : /^[A-Za-z]:\\[^\\]/.test(p));

function candidates(sys, dir) {
  const here = [registryPath(sys, dir), homeRegistry(sys)];
  if (["win32", "darwin"].includes(sys.platform)) readAcls(sys, [homeRegistry(sys), ...here, ...peek(sys)].flatMap((p) => aclPaths(sys, p)));
  return [...new Set([...here, ...readIndex(sys).list])].filter((p) => existsSync(p));
}

/** Every registry to look at: this folder's, the home one, and each repo's that a record was ever added to. Trusted ones only. */
export const registries = (sys, dir) => candidates(sys, dir).filter((p) => !untrusted(sys, p));

/**
 * The registries that exist but can't be counted on (#854): ones that can't be trusted, or whose file is not JSON. registries()
 * leaves both out and load() reads both as no records, so a gate that counts what runs must ask here first, and wait.
 */
export function unreadable(sys, dir) {
  const broken = (path) => {
    const { text } = readChecked(sys, path);
    try { JSON.parse(text ?? "{}"); return false; } catch { return true; }
  };
  return candidates(sys, dir).filter((path) => untrusted(sys, path) || broken(path));
}

/** A skip whose text says what to do: a chmod, where the repo goes, or that the home registry stays off (#231). */
export const FIX = /run chmod|keep the repo|use a repo|move the repo|real path|stay off/;

/** Why each registry, or the index, skipped for something this user can fix was skipped: a list names them, so none hides in silence. */
export const fixable = (sys, dir) => [...new Set([...candidates(sys, dir).map((p) => untrusted(sys, p)), readIndex(sys).why])]
  .filter((why) => FIX.test(why ?? ""));

// Only the records of a file whose mark is its own inode: update() writes it into the file. A patch, an unpacked
// archive or a copy makes a new file, so its records read as none, and the next write replaces them; moving the
// folder keeps the inode. A new file can get a freed inode number back, and then its mark matches: the start time
// check is what still stands (#174, docs/decisions.md row 106).
function parse(text, inode) {
  try {
    const data = JSON.parse(text);
    if (data?.inode !== inode) return [];
    return Array.isArray(data.procs) ? data.procs.filter((r) => r && typeof r === "object") : [];
  } catch { return []; } // a broken file reads as empty; the next write replaces it
}

function read(sys, path) {
  const { text, why, inode } = readChecked(sys, path);
  return why ? { why } : { procs: text === null ? [] : parse(text, inode) };
}

/** The registry's records: [] when it is missing, broken or can't be trusted. sys says who reads (by default, this process). */
export const load = (path, sys = { platform: process.platform, uid: process.getuid?.() ?? null }) => read(sys, path).procs ?? [];

// Writes a file that must not exist yet, so a planted symlink is never followed. Owner-only, whatever the
// umask, or untrusted() would refuse it on the next read. make(inode) gives the text: the new file's own inode.
function writeNew(path, make) {
  rmSync(path, { force: true }); // removes a link itself, never its target
  const fd = openSync(path, "wx", 0o600);
  try { writeFileSync(fd, make(String(fstatSync(fd, { bigint: true }).ino))); } finally { closeSync(fd); }
}

/** An owner-only file written beside path, then renamed over it: the name itself is replaced, even a link planted there, and the inode is kept. */
export function replace(path, make) {
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeNew(tmp, make);
  renameSync(tmp, path);
}

const refuse = (why) => { if (why) throw new Error(`the registry can't be used: ${why}`); };

// Makes git ignore the registry's own files in this clone only, so a later `git add -A` never tracks them (#1017).
// Never a tracked file: init's .onrails/.gitignore stays as it is. If the exclude file can't be written, one line on stderr, once.
let excludeTold = false;
function excludeOwnFiles(sys, dir) {
  const root = dirname(dir), name = basename(dir);
  const wanted = [`/${name}/procs.json`, `/${name}/procs.json.*`, `/${name}/logs/`];
  try {
    const found = git(sys, root, ["rev-parse", "--git-path", "info/exclude"]);
    if (!found) throw new Error("git doesn't say where its exclude file is");
    const file = resolve(root, found), type = kind(file);
    if (type !== "missing" && type !== "file") throw new Error(`${file} isn't a file`);
    const text = readText(file) ?? "", have = text.split(/\r?\n/);
    const missing = wanted.filter((line) => !have.includes(line));
    if (!missing.length) return;
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${text === "" || text.endsWith("\n") ? "" : "\n"}${missing.join("\n")}\n`);
  } catch (error) {
    if (excludeTold) return;
    excludeTold = true;
    process.stderr.write(`the registry could not make git ignore its files in ${root} (${error.message}), so a commit may track them\n`);
  }
}

// The registry's folder and its logs folder, owner-only. Keep the exact tracked ignore that passed untrusted().
function folder(sys, path) {
  refuse(untrusted(sys, path));
  if (path !== homeRegistry(sys)) excludeOwnFiles(sys, dirname(path));
  mkdirSync(join(dirname(path), "logs"), { recursive: true, mode: 0o700 });
  refuse(folders(sys, path)); // what is there now, made by this call or not
  const dir = dirname(path), ignore = join(dir, ".gitignore");
  if (path !== homeRegistry(sys) && trackedEntries(sys, dirname(dir), basename(dir)) === "" && readText(ignore) !== IGNORE) writeNew(ignore, () => IGNORE);
  return dir;
}

/** A log file in the registry's folder, made ready to write. procs-sys.mjs opens it without following a symlink. */
export const logFor = (sys, path, name) => join(folder(sys, path), "logs", `${name}.log`);

// One writer at a time: a lock folder, waited on for 2 s at most; one older than 10 s is left from a crash.
function withLock(path, fn) {
  const lock = `${path}.lock`;
  for (let i = 0; ; i++) {
    try { mkdirSync(lock); break; } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try { if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { recursive: true, force: true }); } catch { /* gone already */ }
      if (i >= 40) throw new Error(`the registry is locked: ${lock}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try { return fn(); } finally { rmSync(lock, { recursive: true, force: true }); }
}

/** Reads, changes and writes the registry under the lock. fn gets the records and returns the new list. Throws on a registry it can't trust. */
export function update(sys, path, fn) {
  folder(sys, path);
  return withLock(path, () => {
    const { procs, why } = read(sys, path);
    refuse(why);
    const next = fn(procs);
    refuse(folders(sys, path)); // the folder the new file goes into, checked again right before it is written
    replace(path, (inode) => JSON.stringify({ version: 1, inode, procs: next }, null, 2) + "\n");
    if (path !== homeRegistry(sys)) remember(sys, path);
    return next;
  });
}

// Best effort: a registry the index misses still shows from its own repo.
function remember(sys, path) {
  try {
    const { list, why } = readIndex(sys, true);
    if (list.includes(path) && !why) return;
    mkdirSync(dirname(indexPath(sys)), { recursive: true, mode: 0o700 });
    const next = [...new Set([...list, path])];
    if (!holderProblem(sys, dirname(dirname(indexPath(sys))), true) && !folderProblem(sys, dirname(indexPath(sys)), true)) replace(indexPath(sys), () => JSON.stringify({ registries: next }, null, 2) + "\n");
  } catch { /* the home folder may be read-only in a sandbox */ }
}

// The machine budget (#843): the [machine] table of docs/profile.toml, else of the home profile. A key that is missing or isn't
// a number of 0 or more takes its default; 0 turns that limit off.
// review_ports is the pool a reviewer takes its preview port from ("from-to", the review ports it always used).
export const DEFAULT_BUDGET = { min_free_ram_gb: 4, max_parallel_previews: 2, review_ports: "4211-4254" };

/** One profile's [machine] table as { min_free_ram_gb, max_parallel_previews, review_ports }, or null when the text has none. */
export function parseBudget(text) {
  const body = String(text ?? "").split(/^\[machine\]\s*$/m)[1]?.split(/^\[/m)[0];
  if (body === undefined) return null;
  const pick = (key) => {
    const n = Number(new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*(\\d+(?:\\.\\d+)?)[ \\t]*(?:#.*)?$`, "m").exec(body)?.[1]);
    return Number.isFinite(n) ? n : DEFAULT_BUDGET[key];
  };
  const [, from, to] = /^[ \t]*review_ports[ \t]*=[ \t]*"(\d{4,5})-(\d{4,5})"[ \t]*(?:#.*)?$/m.exec(body) ?? [];
  const ports = from && Number(from) >= 1024 && Number(from) <= Number(to) && Number(to) <= 65535 ? `${from}-${to}` : DEFAULT_BUDGET.review_ports;
  return { min_free_ram_gb: pick("min_free_ram_gb"), max_parallel_previews: Math.floor(pick("max_parallel_previews")), review_ports: ports };
}

// The repo's root from any folder in it: the nearest folder up from dir that holds a .git (a folder, or a file in a worktree), else dir.
function repoRoot(dir) {
  for (let at = resolve(dir); ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return at;
    if (dirname(at) === at) return dir;
  }
}

/** The budget in force: { ...budget, from }, `from` naming the profile that set it ("the defaults" when neither has a [machine] table). Run from a subfolder it still reads the repo's docs/profile.toml. */
export function readBudget(dir, home = homedir()) {
  const root = repoRoot(dir);
  for (const [path, from] of [[join(root, "docs", "profile.toml"), "docs/profile.toml"], [join(homeDir(home), "profile.toml"), "~/.onrails/profile.toml"]]) {
    const budget = parseBudget(readText(path));
    if (budget) return { ...budget, from };
  }
  return { ...DEFAULT_BUDGET, from: "the defaults" };
}
