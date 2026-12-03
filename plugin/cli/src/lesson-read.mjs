// Safe reads for the kit lesson deny set (#322): local files only, through links only into the project (or, for the
// person's own profile, anywhere outside an .env folder, and only the very file that was checked), never an .env file,
// a folder, a device or a pipe, and never more than MAX_SCAN bytes.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

// Rule 9: .env and its siblings are never opened: a name with `.env` or `.envrc` in it that no letter or digit follows
// (.env.local, .env-local, .env~, `.env ` with a blank, .envrc.private, prod.env, prod.env.local, config.env.production),
// any case (.ENV, .Envrc, for a case-blind file system), and anything inside a folder named so (.env.d/, .envrc.d/).
// Plain look-alikes stay readable (.environment, envoy.ts, env.txt). .env.example is the one that may be, for its
// variable names, and only spelled exactly so as the last part of a path (decision 606-1).
const ENV_NAME = /\.env(rc)?(?![a-z0-9])/i;
export const ENV_EXAMPLE = ".env.example";
const MAX_SCAN = 1024 * 1024;

// A relative path is an env file when any of its parts is named so, except the file .env.example itself.
const isEnvFile = (path) => {
  const parts = path.replaceAll(sep, "/").split("/");
  return parts.some((part, i) => ENV_NAME.test(part) && !(i === parts.length - 1 && part === ENV_EXAMPLE));
};

const inside = (root, path) => {
  const rel = relative(root, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/**
 * Reads files under root. A link is followed only when its real path isn't an .env file and stays under root (or,
 * with `home`, for the person's own profile kept in a dotfiles folder, goes anywhere outside an .env folder); a
 * folder, a device or a pipe is never opened, and a file over MAX_SCAN gives nothing.
 */
export function reader(root, { home } = {}) {
  let top;
  let realHome;
  // The operating system's resolver gives Windows long names and resolved mount points, which the JavaScript one may
  // not, so a protected folder never hides behind a short name such as MYENV~1 (#1351).
  try {
    top = realpathSync.native(root);
    if (home) realHome = realpathSync.native(home);
  } catch {
    return { text: () => "", folder: () => null }; // No such folder: nothing to read.
  }
  // Only the part below base counts, so a project or a home folder that lives in a folder such as /srv/prod.env/
  // still reads.
  const below = (base, real) => (inside(base, real) ? relative(base, real) : null);
  // The person's own profile: a target outside the home folder is judged by every folder on its real path, so a
  // link into ~/.env.d/ or /etc/app.env/ is never read (#1128).
  const clean = (real) => {
    const judged = home ? below(realHome, real) ?? real : below(top, real);
    return judged !== null && !isEnvFile(judged);
  };
  const locate = (path) => {
    if (isEnvFile(path)) return null;
    const real = realpathSync.native(join(top, path));
    return clean(real) ? real : null;
  };
  const text = (path) => {
    try {
      const real = locate(path);
      if (!real) return "";
      // The person's profile: the checked file's device and inode, taken before the open, so a file swapped in after
      // the check is never read (#1351). The project reader keeps reading a file an editor saved over it.
      const checked = home ? statSync(real, { bigint: true }) : undefined;
      return lstatSync(real).isFile() ? readCapped(real, { opened: clean, checked }) : "";
    } catch {
      // A missing or unreadable file adds nothing.
      return "";
    }
  };
  const folder = (path) => {
    try { return locate(path); } catch { return null; } // No such folder.
  };
  return { text, folder };
}

/**
 * A regular file of at most MAX_SCAN bytes, as text; anything else, a bigger file or a NUL byte gives "". With
 * `input` (the lesson file the person names), a link is followed, a pipe is read too, a bigger one gives
 * null, and anything else throws. With `checked` (bigint stats), the opened file must have its device and inode and
 * no other hard link, and with `opened`, the real path of the file actually opened must pass it, before a byte is read, else "".
 */
export function readCapped(path, { input = false, opened, checked } = {}) {
  // A scanned name never waits on a pipe swapped in after the lstat (#1363); the person's own lesson file may be one.
  const flags = input ? 0 : (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const fd = openSync(path, constants.O_RDONLY | flags);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() && !(input && info.isFIFO())) {
      if (input) throw new Error("not a file or a pipe");
      return "";
    }
    if (checked) {
      const open = fstatSync(fd, { bigint: true });
      // A hard link shares the checked path's inode and passes every link check, so a profile file that has another
      // name (such as one under ~/.env.d/) is refused (#1464).
      if (!sameFile(checked, open) || open.nlink > 1n) return "";
    }
    if (opened) {
      const real = openedPath(fd, path);
      if (real === null || !opened(real)) return "";
    }
    const bytes = readUpTo(fd, info.isFile() ? Math.min(info.size, MAX_SCAN) + 1 : 64 * 1024);
    if (!bytes) return input ? null : "";
    const text = bytes.toString("utf8");
    return text.includes("\0") ? "" : text;
  } finally {
    closeSync(fd);
  }
}

// The real path of the file an open fd points to (#1128): /proc on Linux; elsewhere the name resolved again, only
// while it is still the same file, else null. A folder swapped for a link after the check is judged here too.
function openedPath(fd, path) {
  try {
    return readlinkSync(`/proc/self/fd/${fd}`);
  } catch {
    // No /proc here: resolve the name again below.
  }
  const again = realpathSync.native(path);
  return sameFile(statSync(again, { bigint: true }), fstatSync(fd, { bigint: true })) ? again : null;
}

// Two bigint stats are the same file when device and inode match. Inode 0, which some file systems give every file,
// proves nothing (#1363).
const sameFile = (a, b) => a.ino !== 0n && b.ino !== 0n && a.dev === b.dev && a.ino === b.ino;

// Reads an open file or pipe in chunks of at most `chunk` bytes until it ends; null once it passes MAX_SCAN. It never
// reads past MAX_SCAN and one byte, from a pipe too. A regular file's first chunk is one byte past the size it says,
// so a file that grew past the cap is still caught.
function readUpTo(fd, chunk) {
  const buffer = Buffer.allocUnsafe(chunk);
  const parts = [];
  let size = 0;
  for (let n; size <= MAX_SCAN && (n = readSync(fd, buffer, 0, Math.min(chunk, MAX_SCAN + 1 - size), null)) > 0;) {
    parts.push(Buffer.from(buffer.subarray(0, n)));
    size += n;
  }
  return size > MAX_SCAN ? null : Buffer.concat(parts);
}
