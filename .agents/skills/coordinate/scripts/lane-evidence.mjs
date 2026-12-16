// The lane check uses pinned Git trees and Git's content detection as evidence for an unread change.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attributed, checkoutRoot, git, trustedRoot } from "./pr-size-trust.mjs";
import { MANIFESTS, skipsDirectory, skipsFile } from "./scan-paths.mjs";

export const SHA = /^[0-9a-f]{40}$/;
export const LOCAL_ONLY = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_NO_REPLACE_OBJECTS: "1" };
const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@(?:\s|$)/;
const NO_BLOB = "change with no patch and no matching regular-file blobs";
const CROSS_SCAN = "moves text into or out of the code scan with no patch to read";
const localGit = (args) => git(args, { cwd: checkoutRoot(), env: LOCAL_ONLY });
// pr-rules.mjs's media types, each with the leading bytes (one latin1 character a byte) an added file needs, beside
// binary evidence, to pass unread (#1511). Only a signature whose first byte can't start a JS file counts. JS takes any byte in a comment or a
// string, so a NUL or non-ASCII byte further in proves nothing. null: no such signature, so it never passes unread.
const SIGNATURES = new Map(Object.entries({
  png: "\x89PNG", jpg: "\xff\xd8\xff", jpeg: "\xff\xd8\xff", ico: "\0\0\x01\0", ttf: "\0\x01\0\0",
  gif: null, webp: null, bmp: null, woff: null, woff2: null, otf: null, pdf: null,
}));

/** The patch starts at the PR's merge base, which can differ from the target branch tip. */
export function localMergeBase(base, head) {
  if (!SHA.test(base ?? "") || !SHA.test(head ?? "")) return "";
  try {
    const from = localGit(["merge-base", "--all", base, head]).trim();
    return SHA.test(from) ? from : "";
  } catch {
    return ""; // A missing or ambiguous merge base can't prove anything about the old entry.
  }
}

/** A patch is readable only when its hunks are complete and account for both counts GitHub reported. */
export function readablePatch(lines, additions, deletions) {
  let oldLeft = 0, newLeft = 0, added = 0, removed = 0;
  let inHunk = false;
  for (const [i, line] of lines.entries()) {
    const header = HUNK.exec(line);
    if (header) {
      if (oldLeft !== 0 || newLeft !== 0) return false;
      oldLeft = Number(header[1] ?? 1);
      newLeft = Number(header[2] ?? 1);
      inHunk = true;
    } else if (line === "" && i === lines.length - 1) {
      break;
    } else {
      if (!inHunk) return false;
      if (line === "\\ No newline at end of file") continue;
      switch (line[0]) {
        case " ": oldLeft--; newLeft--; break;
        case "-": oldLeft--; removed++; break;
        case "+": newLeft--; added++; break;
        default: return false;
      }
      if (oldLeft < 0 || newLeft < 0) return false;
    }
  }
  return oldLeft === 0 && newLeft === 0 && added + removed > 0 && added === additions && removed === deletions;
}

function treeEntries(rev, paths) {
  return localGit(["--literal-pathspecs", "ls-tree", "--full-tree", "--format=%(objectmode) %(objecttype) %(objectname)", "-z", rev, "--", ...paths]);
}

function regularBlob(rev, path) {
  return /^100(?:644|755) blob ([0-9a-f]{40})\0$/.exec(treeEntries(rev, [path]))?.[1];
}

/** True when the suspicious-code scan's walk skips `path` at `rev`, false when it reads it, undefined when a manifest
 * there is a link it can't judge. Throws when the tree can't be read. */
export function scanSkipped(rev, path) {
  const dirs = path.split("/");
  if (skipsFile(dirs.pop())) return true;
  for (const [i, dir] of dirs.entries()) {
    const skipped = skipsDirectory(dir, i === 0, () => {
      const parent = dirs.slice(0, i).join("/");
      const entries = treeEntries(rev, MANIFESTS.map((name) => `${parent}/${name}`));
      if (!entries) return false;
      // A symlink's presence in the tree doesn't say whether existsSync in the scanner can follow it.
      if (entries.split("\0").some((entry) => /^(?:100644|100755|040000) /.test(entry))) return true;
      return undefined;
    });
    if (skipped !== false) return skipped;
  }
  return false;
}

function gitBinaries(blobs) {
  const objects = localGit(["rev-parse", "--path-format=absolute", "--git-path", "objects"]).trim();
  const scratch = mkdtempSync(join(tmpdir(), "onrails-lane-binary-"));
  try {
    // Only borrow objects. A fresh repo has no attributes from either tree or from the original Git directory.
    const isolated = (args, input) => git(args, { cwd: scratch, input, trust: false, env: LOCAL_ONLY });
    isolated(["init", "--bare", "--template=", "--object-format=sha1", "-q"]);
    writeFileSync(join(scratch, "objects", "info", "alternates"), `${objects}\n`);
    const empty = isolated(["hash-object", "-w", "--stdin"], "").trim();
    return [...new Set(blobs)].every((sha) =>
      /^-\t-\t/.test(isolated(["diff", "--numstat", "--no-ext-diff", "--no-textconv", sha, empty, "--"])));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** The blob's first bytes, as latin1; throws when it can't be read. git() decodes UTF-8, which loses bytes like \x89, so
 * this reads raw. The small maxBuffer stops git early instead of loading the whole blob. */
function firstBytes(blob) {
  const trust = trustedRoot();
  const r = spawnSync("git", [...(trust ? ["-c", `safe.directory=${trust}`] : []), "cat-file", "blob", blob], {
    // stderr is ignored: maxBuffer covers it too, and a long error message would pass for the early stop.
    cwd: checkoutRoot(), maxBuffer: 16, stdio: ["ignore", "pipe", "ignore"],
    // Only these variables: no token, no inherited GIT_*, no global or system config.
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1", ...LOCAL_ONLY },
  });
  // ENOBUFS is the expected stop on a blob longer than maxBuffer; its first bytes are in stdout.
  if (r.error ? r.error.code !== "ENOBUFS" : r.status !== 0) throw new Error("git cat-file couldn't read the blob");
  return r.stdout.toString("latin1");
}

const extension = (path) => /\.([^./]+)$/.exec(path)?.[1].toLowerCase();

/** True when the blob starts with its media extension's own signature (#1511); throws when it can't be read. */
function signed(path, blob) {
  const signature = SIGNATURES.get(extension(path));
  return Boolean(signature) && firstBytes(blob).startsWith(signature);
}

/** What local Git shows about the file a pull request adds at `head`. Binary evidence is NUL bytes in its blob, or a
 * `binary` attribute at the merge base, never at the head (#1480). With it, "binary", the one answer pr-rules.mjs
 * passes, is for a media file that starts with its own extension's signature, and every other file is "risky" (#1511).
 * Without it, "empty" for 0 bytes, else null: no evidence, a failed read included. */
export function addedEvidence(path, { base, head }) {
  try {
    const blob = regularBlob(head, path);
    if (!blob) return null;
    let binary = gitBinaries([blob]);
    if (!binary) {
      const from = localMergeBase(base, head);
      binary = Boolean(from) && attributed([path], from, "binary").has(path);
    }
    if (!binary) return localGit(["cat-file", "-s", blob]).trim() === "0" ? "empty" : null;
    return signed(path, blob) ? "binary" : "risky";
  } catch {
    return null; // A blob or tree that can't be read proves nothing.
  }
}

/** The reason an unread zero-count change fails, "risky" for one that goes to the risky lane, or null when the local
 * evidence permits an exemption. Binary evidence excuses a modified media file only when its new blob starts with its
 * own signature, as for an added one (#1540): else a later change could swap a real image for a script Node runs. A
 * renamed one whose blob changed needs it too (#1623); a pure rename keeps its blob, so it passes as before. */
export function unreadReason(file, { from, head, crossesProse }) {
  const { filename, previous_filename: was, status, sha, binary } = file;
  const previous = status === "renamed" ? was : filename;
  if (!from || !previous || !SHA.test(sha ?? "")) return NO_BLOB;
  try {
    if (status === "renamed") {
      const before = scanSkipped(from, was);
      const after = scanSkipped(head, filename);
      if (before === undefined || after === undefined || before !== after) return CROSS_SCAN;
    }
    const current = regularBlob(head, filename);
    if (current !== sha) return NO_BLOB;
    const prior = status === "added" ? undefined : regularBlob(from, previous);
    if (!crossesProse && current === prior) return null;
    if (binary && (prior || status === "added") && gitBinaries(prior ? [prior, current] : [current])) {
      const media = (status !== "renamed" || current !== prior) && SIGNATURES.has(extension(filename));
      return !media || signed(filename, current) ? null : "risky";
    }
    return crossesProse ? CROSS_SCAN : NO_BLOB;
  } catch {
    return NO_BLOB; // Unreadable trees or blobs are missing evidence.
  }
}
