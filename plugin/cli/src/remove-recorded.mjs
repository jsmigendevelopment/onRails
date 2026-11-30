import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, sep, win32 } from "node:path";
import { hash, pruneEmptyDirs } from "./files.mjs";

const BIG = { bigint: true };
const OPTIONAL = { ...BIG, throwIfNoEntry: false };
const READ = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

function components(target) {
  if (!target || target.includes("\0")) throw new Error("expected a relative file path");
  const normalized = posix.normalize(target).replace(/\/$/, "");
  const windows = process.platform === "win32";
  const drive = /^[a-z]:/i;
  if (isAbsolute(target)) throw new Error("absolute path");
  // Backslashes and drive letters separate names only where the platform reads them so; elsewhere they are ordinary names.
  if (windows && (win32.isAbsolute(target) || drive.test(target) || drive.test(normalized))) throw new Error("absolute or drive-qualified path");
  if (windows && target.includes("\\")) throw new Error("backslashes are invalid in manifest paths");
  if (windows && target.includes(":")) throw new Error("colons are invalid in Windows manifest paths");
  if (normalized === ".") throw new Error("path names the project root");
  const parts = normalized.split("/");
  if (parts.includes("..")) throw new Error("path escapes the project root");
  // Check encoded traversal spellings without using the decoded string for filesystem access.
  const decoded = target.replace(/%(?:25)*(2e|2f|5c)/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  if (decoded !== target && decoded.split(/[\\/]/).includes("..")) throw new Error("encoded parent traversal");
  return parts;
}

function inside(root, path) {
  const rel = relative(root, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// A name that cannot exist (absent, under a plain file, too long) is simply missing, as it always was.
const missing = (error) => ["ENOENT", "ENOTDIR", "ENAMETOOLONG"].includes(error.code);

function locate(projectDir, target) {
  try {
    return locateChecked(projectDir, target);
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

function locateChecked(projectDir, target) {
  const parts = components(target);
  const root = realpathSync.native(projectDir);
  const rootEntry = lstatSync(root, BIG);
  if (!rootEntry.isDirectory()) throw new Error("project root is no longer a directory");
  let parent = root;
  for (const part of parts.slice(0, -1)) {
    const path = join(parent, part);
    if (!lstatSync(path, OPTIONAL)) return null;
    parent = realpathSync.native(path);
    if (parent !== root && !inside(root, parent)) throw new Error("parent resolves outside the project root");
  }
  const parentEntry = lstatSync(parent, BIG);
  if (!parentEntry.isDirectory()) return null;
  const path = join(parent, parts.at(-1));
  const entry = lstatSync(path, OPTIONAL);
  if (!entry) return null;
  let readPath = path;
  let fileEntry = entry;
  if (entry.isSymbolicLink()) {
    // A link that stays inside the project is deleted as a link, as before; a dangling link or one to a folder (the project folder itself included) is skipped.
    readPath = realLink(path);
    if (readPath === null || readPath === root) return null;
    if (!inside(root, readPath)) throw new Error("symbolic link resolves outside the project root");
    fileEntry = lstatSync(readPath, OPTIONAL);
    if (!fileEntry?.isFile()) return null;
  } else {
    if (!entry.isFile()) return null;
    if (!inside(root, realpathSync.native(path))) throw new Error("file resolves outside the project root");
  }
  return { root, rootEntry, parentEntry, path, readPath, entry, fileEntry, original: join(root, ...parts) };
}

// Where a link finally lands, or null when it dangles or loops (there is nothing to delete then).
function realLink(path) {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if (missing(error) || error.code === "ELOOP") return null;
    throw error;
  }
}

const sameEntry = (a, b) => a.dev === b.dev && a.ino === b.ino;
const sameStat = (a, b) => a.isSymbolicLink() === b.isSymbolicLink() && sameEntry(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
const sameFile = (a, b) => b.isFile() && sameStat(a, b);

/** Checks the path before reading it and fingerprints the opened regular file. */
export function inspectRecordedFile(projectDir, target) {
  const file = locate(projectDir, target);
  if (!file) return null;
  const fd = openSync(file.readPath, READ);
  try {
    if (!sameFile(file.fileEntry, fstatSync(fd, BIG))) throw new Error("file changed while checking it");
    const digest = hash(readFileSync(fd));
    if (!sameFile(file.fileEntry, fstatSync(fd, BIG))) throw new Error("file changed while reading it");
    return { ...file, digest };
  } finally {
    closeSync(fd);
  }
}

/** Uses a stable one-line reason without echoing system paths or untrusted text. */
export const removalReason = (error) => error.code ? `filesystem check failed: ${error.code}` : error.message;

/** Removes only the checked file and returns a reason if it cannot be removed safely. */
export function removeRecordedFile(projectDir, target, checked) {
  let file;
  try {
    file = inspectRecordedFile(projectDir, target);
    if (!file || file.root !== checked.root || file.path !== checked.path || file.readPath !== checked.readPath
        || !sameEntry(checked.rootEntry, file.rootEntry) || file.digest !== checked.digest
        || realpathSync.native(dirname(file.original)) !== dirname(file.path)
        || !sameEntry(checked.parentEntry, lstatSync(dirname(file.path), BIG))
        || !sameStat(checked.entry, lstatSync(file.path, BIG))
        || !sameFile(checked.fileEntry, lstatSync(file.readPath, BIG))) {
      return "file or parent changed before deletion";
    }
    // #917: Node has no portable atomic compare-and-unlink. Recheck immediately before unlink.
    unlinkSync(file.path);
  } catch (error) {
    return removalReason(error);
  }
  pruneEmptyDirs(file.root, file.original);
  return null;
}
