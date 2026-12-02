// Preflight fingerprints and local-record mode used by /back.
import { createHash, randomBytes } from "node:crypto";
import {
  accessSync, closeSync, constants, fstatSync, ftruncateSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readSync,
  realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { checkoutKey, outsideOrUnread, repoLayout } from "./preflight-layout.mjs";

import { notOwnFolder, othersCanSwapIn, othersCanWrite, readWinAcls } from "./preflight-owner.mjs";
import { readRecord, recordLine } from "./preflight-output.mjs";
import { above, macProblem, readAcls } from "./procs-path.mjs";
import { realSys as registrySys } from "./procs-sys.mjs";

const LIMIT = 4096;
const VERSION = 1;
export const NO_LOCAL_HOOKS = "no verified empty hooks folder could be made for this run";
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const entry = (path) => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const regular = (stat) => stat?.isFile() && stat.nlink === 1n;
const sameEntry = (current, saved) => current?.dev === saved.dev && current?.ino === saved.ino && saved.ino !== 0n;

/** Use a separate, empty directory for Git hooks, even when other probes have already used the temp base. */
export function localGitProbes(sys, base) {
  let folder;
  try {
    if (base) {
      const dir = mkdtempSync(join(base, "no-hooks-"));
      const stat = entry(dir);
      if (!notOwnFolder(dir, { platform: sys.platform })) folder = { dir, stat };
    }
  } catch {
    // The Git check must stay limited until it can verify the hooks directory.
  }
  const ready = () => {
    try {
      return folder && sameFolder(folder) && !notOwnFolder(folder.dir, { platform: sys.platform })
        && readdirSync(folder.dir).length === 0;
    } catch {
      return false;
    }
  };
  // A Git override can send refs or writable traces to a path outside Git's own metadata.
  const env = Object.fromEntries(Object.keys(sys.env).filter((key) => /^GIT_/i.test(key)).map((key) => [key, undefined]));
  const traceOff = { GIT_TRACE2: "0", GIT_TRACE2_EVENT: "0", GIT_TRACE2_PERF: "0" };
  const gitSys = {
    ...sys,
    run(cmd, args, opts) {
      if (cmd !== "git") return sys.run(cmd, args, opts);
      if (!ready()) return null;
      return sys.run(cmd, args, {
        ...opts,
        // Keep the verified path out of the plain arguments a Windows git.cmd shim accepts.
        env: { ...env, ...traceOff, ...opts.env,
          GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: folder.dir },
      });
    },
  };
  return {
    ready,
    traceOff: { ...Object.fromEntries(Object.entries(env).filter(([key]) => /^GIT_TRACE/i.test(key))), ...traceOff },
    sys: gitSys,
    async verify(opts) {
      // Git before 2.31 can ignore the environment override and still succeed at writing a ref.
      const found = await gitSys.run("git", ["config", "--get", "core.hooksPath"], opts);
      return found?.ok && found.out.trim() === folder.dir && ready();
    },
  };
}

function recordFolders(home, layout, { platform, winAclReader, macAcls }, { createCache = false, prepareState = false } = {}) {
  try {
    const dir = realpathSync.native(home);
    if (outsideOrUnread(dir, layout) !== true) return {};
    const onrails = join(dir, ".onrails");
    const cachePath = join(onrails, "preflight");
    const statePath = join(onrails, "state");
    const homePaths = [...above(dir), dir];
    const aclFolders = [...homePaths, onrails, cachePath, statePath];
    const readCacheAcls = () => platform === "win32" ? readWinAcls(aclFolders, winAclReader) : undefined;
    let winAcls = readCacheAcls();
    if (othersCanSwapIn(dir, { platform, winAcls })) return {};
    const mac = platform === "darwin" && { platform, macAcls: macAcls ?? registrySys({ platform }).macAcls };
    if (mac) {
      readAcls(mac, aclFolders);
      if (homePaths.some((path) => macProblem(mac, path))) return {};
    }
    const checked = (base, child, make) => {
      try {
        if (!sameFolder(base)) return;
        let stat = entry(child);
        if (!stat && make) {
          try { mkdirSync(child, { mode: 0o700 }); } catch (error) {
            if (error.code !== "EEXIST") throw error;
          }
          stat = entry(child);
          winAcls = readCacheAcls();
        }
        if (!stat) return null;
        if (!stat.isDirectory() || realpathSync.native(child) !== child || outsideOrUnread(child, layout) !== true) return;
        // On path-based I/O, a shared parent could redirect a record before the open.
        if (platform === "win32" ? othersCanWrite(child, { platform, winAcls })
          : stat.uid !== BigInt(process.getuid?.() ?? -1) || (stat.mode & 0o022n) || (mac && macProblem(mac, child))) return;
        return { dir: child, stat };
      } catch {
        // Undefined means the path could not be checked, unlike a known missing directory.
        return undefined;
      }
    };
    const parent = checked({ dir, stat: entry(dir) }, onrails, createCache);
    if (!parent) return { folder: parent };
    const folder = checked(parent, cachePath, createCache);
    // Prepare the separate state folder before a cache pass can outlive a read-only parent.
    const state = checked(parent, statePath, prepareState && folder !== null);
    return { parent, folder, state };
  } catch {
    return {}; // Inaccessible storage is a cache miss.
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

function withFolder(folder, platform, use) {
  if (!folder || !sameFolder(folder)) return "";
  let fd;
  try {
    if (platform !== "linux") return use(folder.dir);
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
    accessSync(file, constants.W_OK);
    const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = constants;
    fd = openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    const opened = fstatSync(fd, { bigint: true });
    if (!regular(opened) || opened.dev !== before.dev || opened.ino !== before.ino || opened.size > LIMIT) return "";
    const data = Buffer.alloc(LIMIT + 1);
    let size = 0;
    while (size < data.length) {
      const bytes = readSync(fd, data, size, data.length - size, null);
      if (bytes === 0) {
        const after = fstatSync(fd, { bigint: true });
        if (BigInt(size) !== opened.size || after.size !== opened.size || after.mtimeNs !== opened.mtimeNs
          || after.ctimeNs !== opened.ctimeNs || !regular(after) || !sameEntry(entry(file), opened)) return "";
        return UTF8.decode(data.subarray(0, size));
      }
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
      writeFileSync(fd, line);
    } finally {
      closeSync(fd);
    }
    if (!sameFolder(folder)) return;
    renameSync(temp, file);
    cleanup = sameFolder(folder) ? null : file;
    return cleanup === null;
  } finally {
    // Clean up only our file, including when another writer has already replaced the record.
    if (cleanup && written && sameEntry(entry(cleanup), written)) rmSync(cleanup, { force: true });
  }
}

function retireLine(folder, path, name) {
  const file = join(path, name);
  const before = entry(file);
  if (!regular(before)) return true;
  if (!sameFolder(folder)) return false;
  try {
    rmSync(file, { force: true });
    return true;
  } catch {
    // A read-only directory can still contain a writable record. Clear only the verified file.
    const { O_WRONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = constants;
    const fd = openSync(file, O_WRONLY | O_NOFOLLOW | O_NONBLOCK);
    try {
      const opened = fstatSync(fd, { bigint: true });
      if (!regular(opened) || !sameEntry(opened, before) || !sameEntry(entry(file), opened) || !sameFolder(folder)) return false;
      ftruncateSync(fd, 0);
      return "cleared";
    } finally {
      closeSync(fd);
    }
  }
}

function stateInvalidation(state, platform, name) {
  if (state === null) return null;
  return withFolder(state, platform, (path) => {
    const file = join(path, name);
    const token = entry(file) ? readLine(file) : null;
    return sameFolder(state) ? token : "";
  });
}

/** A short hash of what makes this sandbox this sandbox. It moves when the machine, the tool, Node, the project's install settings or its read mark change. */
export const fingerprint = (parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 12);

/** Opens the local record for this invocation. Write returns an error if a stale pass could not be invalidated. */
export function localRecord(dir, { home = homedir(), platform = process.platform, winAclReader, macAcls } = {}) {
  const layout = repoLayout(dir);
  const key = layout && checkoutKey(dir);
  const name = key && createHash("sha256").update(key).digest("hex") + ".json";
  const invalid = `${name}.invalid`;
  const ownership = { platform, winAclReader, macAcls };
  return {
    read() {
      if (!name || checkoutKey(dir) !== key) return null;
      const { parent, folder, state } = recordFolders(home, layout, ownership);
      const invalidation = stateInvalidation(state, platform, invalid);
      if (invalidation === "") return null;
      const line = withFolder(folder, platform, (path) => {
        // A directory that cannot retire an entry is ineligible to supply a hit.
        accessSync(path, constants.W_OK);
        const text = readLine(join(path, name));
        return sameFolder(folder) ? text : "";
      });
      const reusable = line && withFolder(parent, platform, (path) => !entry(join(path, invalid)) && sameFolder(parent));
      if (!reusable || !sameFolder(folder) || checkoutKey(dir) !== key) return null;
      try {
        const record = JSON.parse(line);
        return record?.version === VERSION && record.gitWriteVerified === true && typeof record.environment === "string"
          && (record.invalidation ?? null) === invalidation
          ? readRecord(record.environment) : null;
      } catch {
        return null; // A malformed or incomplete record is a cache miss.
      }
    },
    write(report) {
      const gitWriteVerified = report.results.some(({ id, status }) => id === "git" && status === "ok");
      const discard = report.ok && (!gitWriteVerified || report.results.some(({ status }) => status === "limited"));
      // The probes can take a while. Recheck where the cache points before writing.
      const current = name && checkoutKey(dir) === key && repoLayout(dir);
      if (!current) return;
      const { parent, folder, state } = recordFolders(home, current, ownership, { createCache: !discard, prepareState: true });
      if (!discard) {
        // Keep state markers in place so publishing a pass cannot remove a concurrent invalidation.
        const token = stateInvalidation(state, platform, invalid);
        const line = JSON.stringify({ version: VERSION, gitWriteVerified, environment: recordLine(report),
          ...(token && { invalidation: token }) }) + "\n";
        if (withFolder(folder, platform, (path) => writeLine(folder, path, name, line))) {
          withFolder(parent, platform, (path) => retireLine(parent, path, invalid));
          return;
        }
        if (report.ok) return;
      }
      if (folder === null) return;
      const retired = withFolder(folder, platform, (path) => retireLine(folder, path, name));
      if (retired === true) return;
      // Either marker prevents reuse after the cache permissions return.
      if (!retired && !withFolder(parent, platform, (path) => writeLine(parent, path, invalid, "invalid\n"))
        && !withFolder(state, platform, (path) => writeLine(state, path, invalid, randomBytes(16).toString("hex")))) {
        return `Could not invalidate the previous local preflight record. Delete ${join(home, ".onrails", "preflight", name)} before retrying.`;
      }
      report.warnings.push("Could not remove the previous local preflight record. Check permissions for ~/.onrails/preflight.");
    },
  };
}
