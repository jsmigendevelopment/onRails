// brain-read: reads the project brain's files from the working tree or from one git revision, and finds the commit
// that last changed each file (#2437). Only git and the file system: no network, no model.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** The folders and files the brain is made of, for the one `git log` that finds each file's revision. */
export const BRAIN_PATHS = ["docs/cto", "docs/decisions", "docs/research-digest.md"];

const git = (root, args, input) =>
  execFileSync("git", ["-C", root, ...args], { input, maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "ignore"] });

/** The full commit id of `rev`, or null when `root` is not a repo or the revision is unknown. */
export function commitOf(root, rev = "HEAD") {
  try { return git(root, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]).toString().trim() || null; } catch { return null; }
}

/** Each path under `paths` mapped to the newest commit at or before `rev` that changed it. One git call. */
function revisions(root, rev, paths) {
  const found = new Map();
  let out;
  try { out = git(root, ["log", "--format=%x00%H", "--name-only", "--no-renames", rev, "--", ...paths]).toString(); } catch { return found; }
  for (const block of out.split("\0").slice(1)) {
    const [sha, ...files] = block.split("\n").map((l) => l.trim()).filter(Boolean);
    for (const file of files) if (!found.has(file)) found.set(file, sha);
  }
  return found;
}

/** Reads the working tree under `root`. Revisions come from HEAD's history; a file git doesn't know has none. */
export function treeReader(root) {
  const head = commitOf(root);
  const revs = head ? revisions(root, head, BRAIN_PATHS) : new Map();
  return {
    revision: head,
    list(dir) {
      try { return readdirSync(join(root, dir)).filter((n) => statSync(join(root, dir, n)).isFile()).sort(); } catch { return null; }
    },
    read(path) {
      const abs = join(root, path);
      try { return existsSync(abs) && statSync(abs).isFile() ? readFileSync(abs, "utf8") : null; } catch { return null; }
    },
    revisionOf: (path) => revs.get(path) ?? null,
  };
}

/** Reads every blob in `paths` at commit `sha` with one `git cat-file --batch`. Missing paths are left out. */
function blobs(root, sha, paths) {
  const found = new Map();
  if (!paths.length) return found;
  const out = git(root, ["cat-file", "--batch"], paths.map((p) => `${sha}:${p}`).join("\n") + "\n");
  let at = 0;
  for (const path of paths) {
    const end = out.indexOf(10, at);
    const header = out.subarray(at, end).toString();
    at = end + 1;
    const m = /^[0-9a-f]+ blob (\d+)$/.exec(header);
    if (!m) continue;
    found.set(path, out.subarray(at, at + Number(m[1])).toString("utf8"));
    at += Number(m[1]) + 1;
  }
  return found;
}

/** Reads the files as they are at `rev`. Throws when `rev` is not a commit of the repo at `root`. */
export function revisionReader(root, rev) {
  const sha = commitOf(root, rev);
  if (!sha) throw new Error(`${rev} is not a commit in ${root}`);
  const revs = revisions(root, sha, BRAIN_PATHS);
  const cache = new Map();
  return {
    revision: sha,
    list(dir) {
      let out;
      try { out = git(root, ["ls-tree", "--name-only", `${sha}:${dir}`]).toString(); } catch { return null; }
      return out.split("\n").filter(Boolean).sort();
    },
    /** Loads many paths at once, so a whole folder costs one git call. */
    preload(paths) {
      for (const [p, text] of blobs(root, sha, paths.filter((p) => !cache.has(p)))) cache.set(p, text);
      for (const p of paths) if (!cache.has(p)) cache.set(p, null);
    },
    read(path) {
      if (!cache.has(path)) this.preload([path]);
      return cache.get(path);
    },
    revisionOf: (path) => revs.get(path) ?? null,
  };
}
