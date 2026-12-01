// The per-checkout preflight record used by /back.
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync,
  realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { checkoutKey, outsideOrUnread, repoLayout } from "./preflight-layout.mjs";

const LIMIT = 4096;
const entry = (path) => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const regular = (stat) => stat?.isFile() && stat.nlink === 1n;

function cacheFolder(home, layout, create) {
  try {
    let dir = realpathSync.native(home);
    if (outsideOrUnread(dir, layout) !== true) return null;
    for (const part of [".onrails", "preflight"]) {
      dir = join(dir, part);
      let stat = entry(dir);
      if (!stat && create) {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        stat = entry(dir);
      }
      // Use only real directories and refuse paths into any checkout of this repository.
      if (!stat?.isDirectory() || outsideOrUnread(dir, layout) !== true) return null;
    }
    return dir;
  } catch {
    // Missing or inaccessible storage is a cache miss.
    return null;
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
    const size = readSync(fd, data);
    return size <= LIMIT ? data.toString("utf8", 0, size) : "";
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function writeLine(folder, name, line) {
  const file = join(folder, name);
  const temp = join(folder, `.write-${randomBytes(16).toString("hex")}`);
  let created = false;
  try {
    const before = entry(file);
    if (before && !regular(before)) return;
    const fd = openSync(temp, "wx", 0o600);
    created = true;
    try { writeFileSync(fd, line + "\n"); } finally { closeSync(fd); }
    renameSync(temp, file);
    created = false;
  } finally {
    if (created) rmSync(temp, { force: true });
  }
}

/** Opens the local record for this invocation. Cache I/O failure leaves preflight usable. */
export function localRecord(dir, home = homedir()) {
  const layout = repoLayout(dir);
  const key = layout && checkoutKey(dir);
  const name = key && createHash("sha256").update(key).digest("hex") + ".md";
  return {
    read() {
      const folder = name && cacheFolder(home, layout, false);
      return folder ? readLine(join(folder, name)) : "";
    },
    write(line) {
      try {
        // The probes can take a while. Recheck where the cache points before writing.
        const current = name && checkoutKey(dir) === key && repoLayout(dir);
        const folder = current && cacheFolder(home, current, true);
        if (folder) writeLine(folder, name, line);
      } catch {
        // Local storage is optional. The probe has already reported its result.
      }
    },
  };
}
