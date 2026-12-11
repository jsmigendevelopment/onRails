// The gate's suspicious-code scan on a pull request's own files (#1867), so a builder who runs pr-rules.mjs sees a hit
// before the gate's whole-repo scan tests (AC-838-7, AC-882-4) do. It runs the kit's scanner from main's checkout with
// the same leave-outs as those tests, on a scratch folder that holds the head's version of each file the pull request
// adds or changes, at its own path. Main's code runs; the head's files are only read, from this checkout's objects.
// Only the kit's own repo has that scanner and that test, so anywhere else this checks nothing. A head this checkout
// doesn't hold is skipped with a note: the gate fetches the head first (coordinate step 6.1.2) and its own whole-repo
// scan still runs, and a run without the head keeps main's result (AC-1867-2). A file in a head it holds that it can't
// read, or a scan that doesn't finish, throws: never a pass.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LOCAL_ONLY, scanSkipped } from "./lane-evidence.mjs";
import { checkoutRoot, git } from "./pr-size-trust.mjs";

/** The kit's own scan, as cli/test/suspicious-code.test.mjs runs it: the scanner, with the fixtures, the bundled copy
 * and the hash manifest left out. */
export const KIT_SCAN = {
  scanner: "stacks/tanstack-start/scripts/check-suspicious.ts",
  exclude: ["cli/test/fixtures/suspicious-code", "cli/kit", "plugin/cli/kit/manifest.json"],
};
// The whole kit scans in seconds, and AC-882-4 holds a 100 KB line to 5, so a scan this long is stuck.
const TIMEOUT_MS = 120_000;
// A finding as the scanner prints it, file:line: rule: why. A file name may hold blanks.
const FINDING = /^.+:\d+: \S+: /m;
const REGULAR = /^100(?:644|755)$/;

/** The head's entries for `paths`, as path -> [mode, object]. Throws when its tree can't be read. */
function headEntries(head, paths) {
  // The default format, not --format: %(path) quotes a name with a tab or a quote in it even with -z.
  const listed = git(["--literal-pathspecs", "ls-tree", "--full-tree", "-z", head, "--", ...paths], { cwd: checkoutRoot(), env: LOCAL_ONLY });
  return new Map(listed.split("\0").filter(Boolean).map((entry) => {
    const tab = entry.indexOf("\t");
    const [mode, , object] = entry.slice(0, tab).split(" ");
    return [entry.slice(tab + 1), [mode, object]];
  }));
}

/** Writes the head's version of each file the walk would read under `tree`, at its own path. A symlink or a submodule
 * is no file the walk reads. Throws when a file GitHub lists isn't in the head's tree. */
function layOut(tree, head, paths) {
  const entries = headEntries(head, paths);
  for (const path of paths) {
    const [mode, blob] = entries.get(path) ?? [];
    if (!mode) throw new Error(`${path} isn't in the head's tree in this checkout`);
    if (!REGULAR.test(mode) || scanSkipped(head, path) === true) continue;
    const to = join(tree, path);
    // Two paths that differ only in case land on one file on a case-insensitive disk: one would go unread.
    if (existsSync(to)) throw new Error(`${path} clashes with another file the pull request changes`);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, git(["cat-file", "blob", blob], { cwd: checkoutRoot(), env: LOCAL_ONLY, encoding: "buffer" }));
  }
}

/** True when this checkout holds the commit `head`. */
function holds(head) {
  try {
    git(["cat-file", "-e", `${head}^{commit}`], { cwd: checkoutRoot(), env: LOCAL_ONLY });
    return true;
  } catch {
    return false; // cat-file -e says only yes or no: an error is its no.
  }
}

/** The scanner's report on the files the pull request leaves: `problems`, each finding then its advice, empty when it
 * passes or this checkout has no kit scanner; `skipped`, why it didn't run, when the head isn't here. Throws when a file
 * can't be read or the scan doesn't finish. */
export function scanProblems(files, head) {
  const scanner = join(checkoutRoot(), KIT_SCAN.scanner);
  const paths = files.filter((f) => f.status !== "removed").map((f) => f.filename);
  if (!existsSync(scanner) || !paths.length) return { problems: [] };
  if (!holds(head)) return { problems: [], skipped: `${head} isn't in this checkout` };
  const scratch = mkdtempSync(join(tmpdir(), "onrails-pr-scan-"));
  try {
    const tree = join(scratch, "tree");
    mkdirSync(tree);
    layOut(tree, head, paths);
    const r = spawnSync(process.execPath, [scanner, ".", ...KIT_SCAN.exclude.flatMap((path) => ["--exclude", path])], {
      cwd: tree, encoding: "utf8", timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024,
      // No token and no NODE_OPTIONS: the scanner needs neither.
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
    });
    if (r.status === 0 && !r.error) return { problems: [] };
    if (r.status === 1 && !r.error && FINDING.test(r.stderr)) return { problems: r.stderr.split("\n").filter((line) => line.trim()) };
    throw new Error(`the scanner stopped (${r.error?.code ?? `exit ${r.status}`}): ${String(r.stderr).trim().slice(0, 500)}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
