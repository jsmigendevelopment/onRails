// The lane check uses pinned Git trees and Git's content detection as evidence for an unread change.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attributed, checkoutRoot, git } from "./pr-size-trust.mjs";
import { MANIFESTS, skipsDirectory, skipsFile } from "./scan-paths.mjs";

export const SHA = /^[0-9a-f]{40}$/;
const LOCAL_ONLY = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_NO_REPLACE_OBJECTS: "1" };
const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@(?:\s|$)/;
const NO_BLOB = "change with no patch and no matching regular-file blobs";
const CROSS_SCAN = "moves text into or out of the code scan with no patch to read";
const localGit = (args) => git(args, { cwd: checkoutRoot(), env: LOCAL_ONLY });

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

function scanSkipped(rev, path) {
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

/** What local Git shows about the file a pull request adds at `head` (#1480): "binary" for NUL bytes in its blob, or a
 * `binary` attribute at the merge base, never at the head; else "empty" for 0 bytes; else null, a failed read included. */
export function addedEvidence(path, { base, head }) {
  try {
    const blob = regularBlob(head, path);
    if (!blob) return null;
    if (gitBinaries([blob])) return "binary";
    const from = localMergeBase(base, head);
    if (from && attributed([path], from, "binary").has(path)) return "binary";
    return localGit(["cat-file", "-s", blob]).trim() === "0" ? "empty" : null;
  } catch {
    return null; // A blob or tree that can't be read proves nothing.
  }
}

/** The reason an unread zero-count change is risky,or null when the local evidence permits an exemption. */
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
    if (binary && (prior || status === "added") && gitBinaries(prior ? [prior, current] : [current])) return null;
    return crossesProse ? CROSS_SCAN : NO_BLOB;
  } catch {
    return NO_BLOB; // Unreadable trees or blobs are missing evidence.
  }
}
