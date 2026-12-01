// Filesystem paths and Git records read by preflight's layout checks.
import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, sep } from "node:path";

/** Something about the layout can't be read or isn't what git writes: the caller fails closed. */
export class Unknown extends Error {}
export const unknown = (path, why) => new Unknown(`${path}: ${why?.code ?? why}`);
// Nothing at that path: no file there, or a file where a folder was expected.
const GONE = new Set(["ENOENT", "ENOTDIR"]);

/** True when something is at path (a symlink is not followed); false when nothing is. Any other error is Unknown. */
export function there(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (GONE.has(error.code)) return false;
    throw unknown(path, error);
  }
}

// Node's resolve() and join() fold ".." as text, and realpathSync does too before it follows symlinks; the system and
// git follow a symlink first. So a path git reads is joined as plain text and resolved with realpathSync.native.
/** The system's real path of path, or null when nothing is there. Any other error is Unknown. */
export function realOrNone(path) {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if (GONE.has(error.code)) return null;
    throw unknown(path, error);
  }
}
export function realOf(path) {
  const real = realOrNone(path);
  if (!real) throw unknown(path, "not there");
  return real;
}
export function isDir(path) {
  try {
    return statSync(path).isDirectory();
  } catch (error) {
    throw unknown(path, error);
  }
}
/** value read from a file in folder, as git joins it: unfolded. */
export const from = (folder, value) => (isAbsolute(value) ? value : `${folder}${sep}${value}`);

/**
 * A one-line file git wrote (a .git file, commondir, a worktree's gitdir) without its line end, or null when there is
 * none. Git drops only the line end: a value with any other space at either end, an empty one, or an odd file is Unknown.
 */
export function record(path) {
  if (!there(path)) return null;
  let text;
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > 4096) throw new Error("not a small file");
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw unknown(path, error);
  }
  const value = text.replace(/[\r\n]+$/, "");
  if (!value || /^\s|\s$|[\r\n\0]/.test(value)) throw unknown(path, "a value git would read another way");
  return value;
}
