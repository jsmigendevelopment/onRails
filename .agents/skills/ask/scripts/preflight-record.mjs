// Preflight fingerprints and local-record mode used by /back.
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync,
  realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { checkoutKey, outsideOrUnread, repoLayout } from "./preflight-layout.mjs";

const LIMIT = 4096;
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const entry = (path) => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const regular = (stat) => stat?.isFile() && stat.nlink === 1n;
const sameEntry = (current, saved) => current?.dev === saved.dev && current.ino === saved.ino && saved.ino !== 0n;

/** Disable hooks for every local-mode Git probe. */
export function localGitProbes(sys, base) {
  let hooksPath = null;
  try {
    // Keep hooks separate from the working directory of the other probes.
    if (base) hooksPath = mkdtempSync(join(base, "no-hooks-"));
  } catch {
    // Fall back to the null device if we cannot make an empty directory.
  }
  hooksPath ??= sys.platform === "win32" ? "NUL" : "/dev/null";
  const setting = `core.hooksPath=${hooksPath}`;
  return {
    hooksPath,
    sys: {
      ...sys,
      run: (cmd, args, opts) => cmd !== "git" ? sys.run(cmd, args, opts)
        : sys.run(cmd, args, { ...opts, config: [setting] }),
      identity: (cmd, args, cwd) => cmd !== "git" ? sys.identity?.(cmd, args, cwd)
        : sys.identity?.(cmd, ["-c", setting, ...args], cwd),
    },
  };
}

function cacheFolder(home, layout, create) {
  try {
    let dir = realpathSync.native(home);
    if (outsideOrUnread(dir, layout) !== true) return null;
    let stat = entry(dir);
    for (const part of [".onrails", "preflight"]) {
      const child = join(dir, part);
      let next = entry(child);
      if (!next && create && sameFolder({ dir, stat })) {
        try { mkdirSync(child, { mode: 0o700 }); } catch (error) {
          if (error.code !== "EEXIST") throw error;
        }
        next = entry(child);
      }
      // Use only real directories and refuse paths into any checkout of this repository.
      if (!next?.isDirectory() || realpathSync.native(child) !== child || outsideOrUnread(child, layout) !== true) return null;
      dir = child;
      stat = next;
    }
    return { dir, stat };
  } catch {
    // Missing or inaccessible storage is a cache miss.
    return null;
  }
}

function sameFolder({ dir, stat }) {
  try {
    const current = entry(dir);
    return Boolean(stat && current?.isDirectory() && sameEntry(current, stat) && realpathSync.native(dir) === dir);
  } catch {
    return false; // A directory that can't be verified is a miss.
  }
}

function withFolder(folder, use) {
  if (!folder || !sameFolder(folder)) return "";
  let fd;
  try {
    if (process.platform !== "linux") return use(folder.dir);
    // Keep Linux I/O on the verified directory even if its original path is redirected.
    fd = openSync(folder.dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    const path = `/proc/self/fd/${fd}`;
    const pinned = statSync(path, { bigint: true });
    if (pinned.isDirectory() && sameEntry(pinned, folder.stat) && sameFolder(folder)) return use(path);
    return "";
  } catch {
    return ""; // Local storage is optional.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function readLine(file) {
  let fd;
  try {
    const before = entry(file);
    if (!regular(before)) return "";
    const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = constants;
    fd = openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    const opened = fstatSync(fd, { bigint: true });
    if (!regular(opened) || opened.dev !== before.dev || opened.ino !== before.ino || opened.size > LIMIT) return "";
    const data = Buffer.alloc(LIMIT + 1);
    let size = 0;
    while (size < data.length) {
      const bytes = readSync(fd, data, size, data.length - size, null);
      if (bytes === 0) return BigInt(size) === opened.size ? UTF8.decode(data.subarray(0, size)) : "";
      size += bytes;
    }
    return ""; // Reading the extra byte proves the record exceeds the cap.
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function writeLine(folder, path, name, line) {
  const file = join(path, name);
  const temp = join(path, `.write-${randomBytes(16).toString("hex")}`);
  let written;
  let cleanup = temp;
  try {
    const before = entry(file);
    if ((before && !regular(before)) || !sameFolder(folder)) return;
    const fd = openSync(temp, "wx", 0o600);
    try {
      written = fstatSync(fd, { bigint: true });
      writeFileSync(fd, line + "\n");
    } finally {
      closeSync(fd);
    }
    if (!sameFolder(folder)) return;
    renameSync(temp, file);
    cleanup = sameFolder(folder) ? null : file;
  } finally {
    // Clean up only our file, including when another writer has already replaced the record.
    if (cleanup && written && sameEntry(entry(cleanup), written)) rmSync(cleanup, { force: true });
  }
}

/** A short hash of what makes this sandbox this sandbox. It moves when the machine, the tool, Node, the project's install settings or its read mark change. */
export const fingerprint = (parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 12);

/** Opens the local record for this invocation. Cache I/O failure leaves preflight usable. */
export function localRecord(dir, home = homedir()) {
  const layout = repoLayout(dir);
  const key = layout && checkoutKey(dir);
  const name = key && createHash("sha256").update(key).digest("hex") + ".md";
  return {
    read() {
      const folder = name && cacheFolder(home, layout, false);
      return withFolder(folder, (path) => {
        const line = readLine(join(path, name));
        return sameFolder(folder) ? line : "";
      });
    },
    write(line) {
      try {
        // The probes can take a while. Recheck where the cache points before writing.
        const current = name && checkoutKey(dir) === key && repoLayout(dir);
        const folder = current && cacheFolder(home, current, true);
        withFolder(folder, (path) => writeLine(folder, path, name, line));
      } catch {
        // Local storage is optional. The probe has already reported its result.
      }
    },
  };
}
