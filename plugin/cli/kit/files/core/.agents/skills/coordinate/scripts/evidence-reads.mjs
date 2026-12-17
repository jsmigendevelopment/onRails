// The git reads evidence.mjs verify repeats, cached and batched (#2053). A claim can match hundreds of records across
// main's history, and each record used to cost a git process per path it compared: over an hour on this repo. Every
// read here returns what the one-process read it stands in for returns, or says it can't, and the caller then makes
// that read. So a verdict never depends on which path answered.
import { spawnSync } from "node:child_process";
import { git } from "./pr-size-trust.mjs";

const cache = new Map();
// Whole-tree lists and history maps grow with the tree and the history, and a catch-up merge asks for them again at its
// first parent, one level deeper each time (#2059). So only the LISTS most recently used are kept, whatever the depth;
// a dropped one is read again from git when asked.
const LISTS = 4;
const lists = new Map();

/** Drops every cached read. verify and mismatch call it first, so nothing carries over from another run in the process. */
export const forget = () => {
  cache.clear();
  lists.clear();
};

/** True when once() already holds a value for `key`. */
export const known = (key) => cache.has(key);

/** fn()'s value, computed once per key until forget(). A throw caches nothing: the next call throws again. */
export function once(key, fn) {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
}

/** fn()'s value, as once() gives it, but only the LISTS values used last are kept (#2059). A throw keeps nothing. */
function recent(key, fn) {
  const value = lists.has(key) ? lists.get(key) : fn();
  lists.delete(key);
  lists.set(key, value);
  if (lists.size > LISTS) lists.delete(lists.keys().next().value);
  return value;
}

/** A path `git ls-tree <rev> -- <path>` reads as itself: no pathspec magic, no `.`, `..` or empty part for git to
 * normalize, and no U+FFFD, which a name that isn't UTF-8 decodes to and which would then match the wrong bytes. */
export const literal = (path) => !path.startsWith(":") && !path.includes("�") && path.split("/").every((p) => p && p !== "." && p !== "..");

const ENTRY = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]*)$/;

/** Every entry at `rev` under `prefix` (the whole tree when empty), trees included, as path → `<mode> <oid>`, from one
 * `ls-tree -r -t`. Where a crafted tree repeats a name, the first entry wins, as entryAt()'s find() picks it. */
export function entries(dir, rev, prefix) {
  return recent(`entries\0${dir}\0${rev}\0${prefix}`, () => {
    const found = new Map();
    for (const line of git(["ls-tree", "-r", "-t", "-z", rev, ...(prefix ? ["--", prefix] : [])], { cwd: dir }).split("\0")) {
      const m = ENTRY.exec(line);
      if (m && !found.has(m[3])) found.set(m[3], `${m[1]} ${m[2]}`);
    }
    return found;
  });
}

/** Calls `each({ status, mode, oid, path }, place)` for each path that differs between `from` and `to`, with its mode and
 * blob at `to` and its place in git's order. No rename pairing: a rename is a delete and an add. git's output stays
 * bytes and each field is decoded alone, so nothing holds the whole diff as text or a list of every change (#2071). A
 * NUL ends any UTF-8 sequence, so a path decodes as it would in the whole output. */
export function eachChange(dir, from, to, each) {
  const out = git(["diff", "--raw", "-z", "--no-renames", "--no-abbrev", from, to], { cwd: dir, encoding: "buffer" });
  // As split("\0") pairs the parts: a header, then its path up to the next NUL or the end. A header with no path after
  // it is left out.
  for (let at = 0, place = 0; at < out.length; place++) {
    const cut = out.indexOf(0, at);
    if (cut < 0) return;
    const next = out.indexOf(0, cut + 1);
    const end = next < 0 ? out.length : next;
    const [, mode, , oid, status] = out.toString("utf8", at, cut).slice(1).split(" ");
    each({ status, mode, oid, path: out.toString("utf8", cut + 1, end) }, place);
    at = end + 1;
  }
}

/** `[mode, type, oid]` of the first entry `git ls-tree <rev> -- <path>` lists for exactly `path`, or null. One process,
 * and nothing kept: a catch-up level asks about its own commit, so a kept list would grow with the levels (#2059). */
export function treeEntry(dir, rev, path) {
  const out = git(["ls-tree", "-z", rev, "--", path], { cwd: dir }).split("\0").filter(Boolean);
  const m = out.map((e) => /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]*)$/.exec(e)).find((x) => x?.[4] === path);
  return m ? m.slice(1, 4) : null;
}

/** The commits `git rev-list <head>` lists, in its order, as sha → place; empty when git can't list them, and the
 * caller then asks merge-base about each commit as before. */
export function history(dir, head, firstParent = false) {
  return recent(`history\0${dir}\0${head}\0${firstParent}`, () => {
    try {
      const shas = git(["rev-list", ...(firstParent ? ["--first-parent"] : []), head], { cwd: dir }).split("\n").filter(Boolean);
      return new Map(shas.map((sha, i) => [sha, i]));
    } catch {
      // Only a speed-up: an empty map sends every question to merge-base, which answers as it always has.
      return new Map();
    }
  });
}

/** True when `sha` is `head` or one of its ancestors. A commit `rev-list <head>` lists is (#2053): one process for all
 * of them. Any other is asked of merge-base, as before, which also peels a tag and answers where rev-list can't. */
export function onBranch(dir, sha, head) {
  if (history(dir, head).has(sha)) return true;
  return once(`ancestor\0${dir}\0${sha}\0${head}`, () => {
    try {
      git(["merge-base", "--is-ancestor", sha, head], { cwd: dir });
      return true;
    } catch {
      // Not an ancestor, or not a commit: either way the record isn't on the branch.
      return false;
    }
  });
}

/** Splits `cat-file --batch` output into oid → { type, bytes }. Stops at anything it can't read, so a short or odd
 * answer leaves those oids out and the caller reads them one by one. */
function parseBatch(out) {
  const found = new Map();
  for (let at = 0; at < out.length;) {
    const end = out.indexOf(10, at);
    if (end < 0) break;
    const m = /^([0-9a-f]+) (\w+) (\d+)$/.exec(out.subarray(at, end).toString("latin1"));
    if (!m) {
      at = end + 1;
      continue;
    }
    const size = Number(m[3]);
    if (out.length < end + 1 + size + 1) break;
    found.set(m[1], { type: m[2], bytes: out.subarray(end + 1, end + 1 + size) });
    at = end + 1 + size + 1;
  }
  return found;
}

/** oid → { type, size } from one `cat-file --batch-check`, through the same git as `cat-file -s`. An oid it leaves out
 * (missing, or the batch failed) is the caller's to size alone, which fails as it always has. */
function sizes(dir, oids) {
  const found = new Map();
  if (!oids.length) return found;
  let out;
  try {
    out = git(["cat-file", "--batch-check"], { cwd: dir, input: `${oids.join("\n")}\n` });
  } catch {
    // Only a speed-up: with nothing sized, each blob goes through the one-process read that reports the failure.
    return found;
  }
  for (const line of out.split("\n")) {
    const m = /^([0-9a-f]+) (\w+) (\d+)$/.exec(line);
    if (m) found.set(m[1], { type: m[2], size: Number(m[3]) });
  }
  return found;
}

/** oid → bytes of each blob in `oids`, from one `cat-file --batch` run by `spawn` (the caller's own git, so it fails
 * where the caller's one-blob read would). Empty when that git fails. */
function blobs(oids, spawn) {
  if (!oids.length) return new Map();
  const r = spawn(Buffer.from(`${oids.join("\n")}\n`));
  if (r.status !== 0 || !Buffer.isBuffer(r.stdout)) return new Map();
  const found = new Map();
  for (const [oid, { type, bytes }] of parseBatch(r.stdout)) if (type === "blob") found.set(oid, bytes);
  return found;
}

/** oid → bytes of each record file in `oids`, read as loadRecords() reads one: through git(). One left out (not a blob,
 * missing, or the batch failed) is the caller's to read alone, and that read reports any failure. */
export function recordFiles(dir, oids) {
  return blobs(oids, (input) => {
    try {
      return { status: 0, stdout: git(["cat-file", "--batch"], { cwd: dir, input, encoding: "buffer" }) };
    } catch (error) {
      // Only a speed-up: each file is then read alone, by the read that reports the failure.
      return { status: error.status ?? 1 };
    }
  });
}

/** oid → "big" for a blob over `cap` bytes, or its bytes for one of at most `cap`: sized as `cat-file -s` sizes it,
 * read by the raw git with `env` that addedRecord() reads a blob with, one batch each. An oid left out is the caller's
 * to size and read alone. */
export function cappedBlobs(dir, oids, cap, env) {
  const sized = sizes(dir, oids);
  const small = oids.filter((oid) => sized.get(oid)?.type === "blob" && sized.get(oid).size <= cap);
  const read = blobs(small, (input) => spawnSync("git", ["-C", dir, "cat-file", "--batch"], { env, input, maxBuffer: small.length * (cap + 128) + 1024 }));
  const found = new Map();
  for (const oid of oids) {
    const { type, size } = sized.get(oid) ?? {};
    if (type === "blob" && size > cap) found.set(oid, "big");
    else if (read.has(oid) && read.get(oid).length === size) found.set(oid, read.get(oid));
  }
  return found;
}
