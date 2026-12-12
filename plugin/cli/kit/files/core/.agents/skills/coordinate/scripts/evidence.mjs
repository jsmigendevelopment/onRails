#!/usr/bin/env node
// Evidence records for a builder's claimed checks (#1349). Tripwire, not proof: agents share the owner's login, so a
// record can't show which process wrote it. The gate still re-runs every check; this catches a false claim.
//   evidence.mjs run --issue <n> [--artifact <path>]... -- <command>
//     Refuses (exit 2) on a dirty worktree, so the result belongs to HEAD. Runs the command itself, measures its exit
//     code and seconds, hashes each artifact (SHA-256) after it ends, and appends one JSON line to
//     docs/evidence/<n>/<sha>.jsonl. Its own exit code is the command's. Prints the `Checks:` line to paste.
//   evidence.mjs verify <pr> --repo <owner>/<name> --sha <head> [--body-file <file>] [--dir <git dir>]
//     Reads the `Checks:` list of the pull request body (one command per `-` line, ended by a blank line). Each claim
//     needs a record with exit code 0 at a commit on the branch, with only evidence files changed since, and each
//     declared artifact must hash the same at the head. Reads git objects only: nothing is checked out or run.
//     Exit 0: verified. 1: a claim with no record, a failing record, a bad hash, code changed after the record, or a
//     record line that can't be read: each is named. 2: a usage or API error.
//   evidence.mjs mismatch --gate <record file> --sha <head> [--dir <git dir>]
//     For `coordinate` 6.1: the gate's own run of a command failed. Exit 1 and `send_back=claim-mismatch` when a
//     valid record says that command exited 0. Exit 0: no mismatch.
// --body-file reads the body from a file instead of GitHub (tests, and a gate that already has it).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { constants } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gh } from "./agent-files.mjs";
import { hideComments } from "./html-comments.mjs";
import { merge } from "./insights-carry.mjs";
import { CAP, recordProblem } from "./insights-land.mjs";
import { git } from "./pr-size-trust.mjs";

const VERSION = 1;
const SHA = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
// The only files that may change between a record's commit and the head: no code can hide under docs/evidence/.
const EVIDENCE = /^docs\/evidence\/(\d+)\/([0-9a-f]{40})\.jsonl$/;
// An insights record's whole path, <day>/<hhmm>-<kind>-<n>-<id>.json (kinds may hold a hyphen: fix-round). Linear: a
// `-` is followed by a letter in the kind group and by a digit after it, so no part can match two ways (#1638).
export const INSIGHTS = /^docs\/insights\/\d{4}-\d{2}-\d{2}\/\d{4}-[a-z]+(?:-[a-z]+)*-\d+-[0-9a-f]{6}\.json$/;
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const HAS_CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const UNSAFE_ENV = /TOKEN|SECRET|PASSWORD|API_KEY|^GIT_|^GH_|^GITHUB_/i;
const FILE_MODES = new Set(["100644", "100755"]);
const SHOWN_FILES = 5;

class Usage extends Error {}
const shown = (text) => String(text).replace(CONTROL, "?");
const quote = (arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function flags(argv, names, multi = []) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!names.includes(a)) {
      if (a.startsWith("--")) throw new Usage(`unknown option ${a}`);
      out._.push(a);
      continue;
    }
    if (argv[i + 1] === undefined) throw new Usage(`${a} needs a value`);
    const value = argv[++i];
    if (multi.includes(a)) (out[a] ??= []).push(value);
    else if (out[a] !== undefined) throw new Usage(`${a} given twice`);
    else out[a] = value;
  }
  return out;
}

/** Paths git reports as changed (including both sides of a rename), except `ok`. -z, so no path is ever unquoted. */
function dirtyPaths(cwd, ok) {
  const parts = git(["status", "--porcelain=v1", "-z", "--untracked-files=all"], { cwd }).split("\0");
  const paths = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].length < 4) continue;
    paths.push(parts[i].slice(3));
    if (/[RC]/.test(parts[i].slice(0, 2))) paths.push(parts[++i]);
  }
  return paths.filter((p) => !EVIDENCE.test(p) && !ok.has(p));
}

/** One artifact's SHA-256, from a regular file inside the worktree (never a link, or a path through one). */
function artifactHash(root, path) {
  if (isAbsolute(path) || path.split(/[\\/]/).includes("..") || path.includes("\0")) throw new Usage(`--artifact ${shown(path)}: must be a path inside the repository`);
  const file = resolve(root, path);
  let real;
  try {
    real = realpathSync(file);
    if (!lstatSync(file).isFile() || relative(realpathSync(root), real) !== relative(root, file)) throw new Error();
  } catch {
    throw new Usage(`--artifact ${shown(path)}: not a regular file inside the repository after the command ended`);
  }
  return sha256(readFileSync(real));
}

function run(argv) {
  const at = argv.indexOf("--");
  const args = at < 0 ? [] : argv.slice(at + 1);
  if (args.length === 0) throw new Usage("usage: evidence.mjs run --issue <n> [--artifact <path>]... -- <command>");
  const opts = flags(argv.slice(0, at), ["--issue", "--artifact"], ["--artifact"]);
  if (!/^[1-9]\d{0,9}$/.test(opts["--issue"] ?? "") || opts._.length) throw new Usage("--issue <n>: the issue number is required");
  // Exactly the text that runs: the claim in the pull request must match it byte for byte.
  const command = args.length === 1 ? args[0] : args.map(quote).join(" ");
  if (!command.trim() || HAS_CONTROL.test(command) || command.length > 1000) throw new Usage("the command must be one line of at most 1000 characters, with no control character");
  const root = realpathSync(git(["rev-parse", "--show-toplevel"], { cwd: process.cwd() }).trim());
  const sha = git(["rev-parse", "HEAD"], { cwd: root }).trim();
  const dirty = dirtyPaths(root, new Set());
  if (dirty.length) throw new Usage(`the worktree has uncommitted changes, so the result would not belong to HEAD: ${shown(dirty.slice(0, SHOWN_FILES).join(", "))}. Commit them first.`);
  const tracked = new Set(git(["ls-files", "-z"], { cwd: root }).split("\0"));
  const started = process.hrtime.bigint();
  // suspicious-code-allow dynamic-exec: the caller (builder or person) names the check; no PR body, record or GitHub text reaches it; one line with no control character, run in the clean checkout; the shell is the point https://github.com/jsmigendevelopment/onRails/issues/1544
  const ran = spawnSync(command, { shell: true, cwd: root, stdio: "inherit" });
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;
  if (ran.error) throw new Usage(`couldn't run the command: ${shown(ran.error.message)}`);
  const exit = ran.status ?? 128 + (constants.signals[ran.signal] ?? 0);
  const artifacts = Object.fromEntries((opts["--artifact"] ?? []).map((p) => [p.replace(/\\/g, "/"), artifactHash(root, p)]));
  // Only an output the repository doesn't track may change: a tracked file, a declared artifact too, is code.
  const moved = dirtyPaths(root, new Set(Object.keys(artifacts).filter((p) => !tracked.has(p))));
  if (moved.length || git(["rev-parse", "HEAD"], { cwd: root }).trim() !== sha) {
    throw new Usage(`the command changed the worktree, so its result is not for ${sha.slice(0, 12)}: ${shown(moved.slice(0, SHOWN_FILES).join(", "))}. No record was written.`);
  }
  const dir = join(root, "docs", "evidence", opts["--issue"]);
  mkdirSync(dir, { recursive: true });
  const record = { v: VERSION, issue: Number(opts["--issue"]), command, exit_code: exit, seconds: Math.round(seconds * 1000) / 1000, sha, artifacts, at: new Date(process.env.ONRAILS_NOW || Date.now()).toISOString(), tool: `evidence.mjs ${VERSION}` };
  appendFileSync(join(dir, `${sha}.jsonl`), `${JSON.stringify(record)}\n`);
  console.log(`Recorded exit ${exit} in docs/evidence/${opts["--issue"]}/${sha}.jsonl\nChecks line: ${command}`);
  return exit;
}

// A line's indentation in columns, a tab reaching the next multiple of 4, as CommonMark counts it.
function columns(line) {
  let width = 0;
  for (const c of line) {
    if (c === " ") width += 1;
    else if (c === "\t") width += 4 - (width % 4);
    else break;
  }
  return width;
}

// A list item or footnote: its indented lines may be its own text, not code, and a fence in it ends with it.
const CONTAINER = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)|^ {0,3}\[\^[^\]]+\]:/;
// May start an HTML block, alone or in a list item or block quote, where GitHub opens no fence and no indented code:
// the first character past whitespace, `>`, list markers and digits is `<`.
const HTML_LIKE = /^[\s>*+\-\d.)]*</;
// What a hidden comment leaves for codeLines(): `<`, which places a line as the comment did, or a NUL where it may not
// (a comment over a line ending moves where GitHub's lines start; a backtick in one turns a fence opener into text).
const shapeOf = (comment) => (/[\r\n`]/.test(comment) ? "\0" : "<");
const CHECKS = /^\s*(?:[-*]\s+)?(?:\*\*)?Checks:(?:\*\*)?\s*$/i;

/** The lines GitHub surely shows as code (CommonMark 0.31, #1937): in a fence that opens and closes as GitHub's does
 * (a backtick opener's info has no backtick; a closer is a run at least as long of the same character, then only spaces
 * or tabs), or in indented code that no paragraph, list item or footnote can hold. Fail-closed (#1976): from the first
 * line it can't place, a NUL, a line that may start an HTML block or a fence opener a list item may hold, no line is code.
 * So does U+2028 or U+2029: a JavaScript `.` stops there, where GitHub reads on to the line end. */
function codeLines(lines) {
  let [fence, code, unsure] = [null, false, false];
  let [canIndent, afterBlank, container] = [true, true, false];
  return lines.map((line) => {
    if (/[\0\p{Zl}\p{Zp}]/u.test(line)) unsure = true;
    if (unsure) return false;
    if (fence) {
      if (/^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1].startsWith(fence)) [fence, canIndent] = [null, true];
      return true;
    }
    const blank = /^[ \t]*$/.test(line);
    if (code && (blank || columns(line) >= 4)) return true;
    code = false;
    if (blank) {
      [canIndent, afterBlank] = [true, true];
      return false;
    }
    if (CONTAINER.test(line)) container = true;
    else if (afterBlank && columns(line) < 2) container = false;
    const indented = canIndent && !container && columns(line) >= 4;
    [canIndent, afterBlank] = [/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line), false];
    if (indented) return (code = true);
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    const opener = f && !(f[1][0] === "`" && f[2].includes("`"));
    if (HTML_LIKE.test(line) || (opener && container)) unsure = true;
    else if (opener) fence = f[1];
    return Boolean(fence);
  });
}

/** The fence lines of the reader before #1937, the floor claims() keeps: any run of three opens, any run as long of the
 * same character closes, whatever follows it. */
function looseFences(lines) {
  let fence = null;
  return lines.map((line) => {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      return true;
    }
    fence = f?.[1] ?? null;
    return Boolean(f);
  });
}

/** `[line, claim]` for each `-` or `*` item right under a `Checks:` line, to the first other line. A hidden line ends it. */
function collect(lines, hidden) {
  const found = [];
  let inList = false;
  lines.forEach((line, i) => {
    if (hidden[i]) inList = false;
    else if (CHECKS.test(line)) inList = true;
    else if (inList && /^\s*[-*]\s+\S/.test(line)) {
      // Only the list marker and wrapping backticks go: the rest is compared to the record exactly.
      const item = line.replace(/^\s*[-*]\s+/, "");
      found.push([i, /^`([^`]+)`$/.exec(item)?.[1] ?? item]);
    } else inList = false;
  });
  return found;
}

/** The `Checks:` commands of a pull request body. HTML comments are dropped first: a `<!--` that is surely code starts
 * none (#1928); any other hides to the next `-->` or the end. Lines end at LF, CRLF or a lone CR, as on GitHub. Two
 * readers run (#1937): one skips every line codeLines() places as code; the one before #1937 skips its own fence lines,
 * and its claims drop out only where every line they span is surely code. So a claim GitHub shows always counts. */
export function claims(body) {
  const text = hideComments(body, "");
  const lines = text.split(/\r\n?|\n/);
  // GitHub drops a byte order mark at the start, so a fence can open right after one.
  const shaped = hideComments(body, shapeOf).replace(/^\u{FEFF}/u, "").split(/\r\n?|\n/);
  // A comment between a lone CR and an LF leaves one line end in `text` and two in `shaped` (#1976), so the lines no
  // longer pair up and none is code. Hiding only ever joins a CR to an LF, so equal counts pair every line.
  const code = shaped.length === lines.length ? codeLines(shaped) : lines.map(() => false);
  const found = collect(lines, code);
  const loose = text.split(/\r?\n/);
  // Where each loose line starts among the lines above: each lone CR in it ends one more.
  const starts = [0];
  for (const line of loose) starts.push(starts.at(-1) + line.split("\r").length);
  for (const [i, claim] of collect(loose, looseFences(loose))) {
    if (!code.slice(starts[i], starts[i + 1]).every(Boolean)) found.push([starts[i], claim]);
  }
  return [...new Set(found.sort((a, b) => a[0] - b[0]).map(([, claim]) => claim))];
}

const gitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !UNSAFE_ENV.test(k)));
const ancestors = new Map();
const onBranch = (dir, sha, head) => {
  const key = `${dir}\0${sha}\0${head}`;
  if (!ancestors.has(key)) {
    try {
      git(["merge-base", "--is-ancestor", sha, head], { cwd: dir });
      ancestors.set(key, true);
    } catch {
      ancestors.set(key, false);
    }
  }
  return ancestors.get(key);
};
/** True for a finish record a builder adds after its evidence (#1638): a path the record's commit lacks, with a record's
 * exact name, a plain 100644 file at the head, at most CAP bytes (sized before it is read) and a valid record. A
 * modified or deleted record, a link, a submodule, an executable or any other name stays a change. */
function addedRecord(dir, sha, { status, mode, oid, path }) {
  if (!INSIGHTS.test(path) || status !== "A" || mode !== "100644" || entryAt(dir, sha, path) !== null) return false;
  if (Number(git(["cat-file", "-s", oid], { cwd: dir }).trim()) > CAP) return false;
  const r = spawnSync("git", ["-C", dir, "cat-file", "blob", oid], { env: gitEnv(), maxBuffer: 2 * CAP });
  return r.status === 0 && recordProblem(path, r.stdout) === null;
}

/** Files that differ between `sha` and the head and are neither evidence files nor insights records added since. */
function codeChanged(dir, sha, head) {
  const parts = git(["diff", "--raw", "-z", "--no-renames", "--no-abbrev", sha, head], { cwd: dir }).split("\0");
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, mode, , oid, status] = parts[i].slice(1).split(" ");
    const path = parts[i + 1];
    if (!EVIDENCE.test(path) && !addedRecord(dir, sha, { status, mode, oid, path })) out.push(path);
  }
  return out;
}

/** The bytes of a regular file at the head, or null (missing, a link or a folder). */
function blobAt(dir, head, path) {
  const out = git(["ls-tree", "-z", head, "--", path], { cwd: dir }).split("\0").filter(Boolean);
  const m = out.map((e) => /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]*)$/.exec(e)).find((x) => x?.[4] === path);
  if (!m || m[2] !== "blob" || !FILE_MODES.has(m[1])) return null;
  const r = spawnSync("git", ["-C", dir, "cat-file", "blob", m[3]], { env: gitEnv(), maxBuffer: 256 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}

const badArtifactPath = (p) => typeof p !== "string" || !p || isAbsolute(p) || p.includes("\0") || p.split("/").includes("..");
/** Why a parsed record line is unusable, or null. */
function shapeProblem(r, file) {
  const [, issue, sha] = EVIDENCE.exec(file);
  if (!r || typeof r !== "object" || Array.isArray(r)) return "not a JSON object";
  if (typeof r.command !== "string" || !r.command) return "command: must be text";
  if (!Number.isInteger(r.exit_code)) return "exit_code: must be a whole number";
  if (r.sha !== sha) return `sha: must be ${sha}, the commit in the file name`;
  if (r.issue !== Number(issue)) return `issue: must be ${issue}, the folder's number`;
  const art = r.artifacts ?? {};
  if (typeof art !== "object" || Array.isArray(art) || Object.entries(art).some(([p, h]) => badArtifactPath(p) || !HEX64.test(h))) return "artifacts: must map paths to SHA-256 hashes";
  return null;
}

/** Every record line under docs/evidence/ at the head, and the lines or files it can't use. */
function loadRecords(dir, head) {
  const records = [];
  const problems = [];
  const entries = git(["ls-tree", "-r", "-z", head, "--", "docs/evidence"], { cwd: dir }).split("\0").filter(Boolean);
  for (const entry of entries) {
    const m = /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]*)$/.exec(entry);
    if (!m) continue;
    const [, mode, , oid, file] = m;
    if (!EVIDENCE.test(file)) {
      problems.push(`${shown(file)}: not an evidence file (only docs/evidence/<issue>/<sha>.jsonl is allowed there)`);
      continue;
    }
    if (!FILE_MODES.has(mode)) {
      problems.push(`${file}: not a regular file`);
      continue;
    }
    git(["cat-file", "blob", oid], { cwd: dir }).split("\n").forEach((text, i) => {
      if (!text.trim()) return;
      let r;
      try {
        r = JSON.parse(text);
      } catch {
        problems.push(`${file}:${i + 1}: not valid JSON`);
        return;
      }
      const why = shapeProblem(r, file);
      if (why) problems.push(`${file}:${i + 1}: ${why}`);
      else records.push({ ...r, command: r.command, where: `${file}:${i + 1}` });
    });
  }
  return { records, problems };
}

/** `<mode> <oid>` of a path at a commit, or null when the commit has no such file. */
function entryAt(dir, rev, path) {
  const found = git(["ls-tree", "-z", rev, "--", path], { cwd: dir }).split("\0").filter(Boolean)
    .map((e) => /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]*)$/.exec(e)).find((m) => m?.[3] === path);
  return found ? `${found[1]} ${found[2]}` : null;
}

/** True when `sha` is in the history of the verifier's own checkout, main as the gate sees it. Nothing from the head says so. */
function onMain(dir, sha) {
  try {
    git(["merge-base", "--is-ancestor", sha, "HEAD"], { cwd: dir });
    return true;
  } catch {
    return false;
  }
}

/** The files still counted as changed after a catch-up merge of main (#1349). A head counts as one only when it has two
 * parents, the second is on main (an ancestor of the verifier's HEAD) and not already in the first, git's clean merge of
 * the two has exactly the head's tree, and the first parent still backs the record. Then nothing is counted as changed:
 * a path left differs from the record as the first parent already did (that parent passes, an earlier catch-up
 * included) or because the clean merge brought it in. An evil merge, a conflict fix, a file reset to an older main
 * version and a side branch fail on one of those; a head whose tree is not the merge's names the paths that differ. */
function afterCatchUp(dir, head, r, claim, changed) {
  const parents = git(["rev-list", "--parents", "-n", "1", head], { cwd: dir }).trim().split(" ").slice(1);
  if (parents.length !== 2) return changed;
  const [branch, main] = parents;
  if (!onMain(dir, main) || onBranch(dir, main, branch)) return changed;
  // carry's merge: merge-tree where git has --write-tree, else a throwaway clone with main's attributes. A conflict or
  // a failure has no tree: no catch-up.
  const merged = merge(dir, branch, main).tree;
  if (!merged || !onBranch(dir, r.sha, branch) || recordProblems(dir, branch, r, claim).length) return changed;
  if (merged === git(["rev-parse", `${head}^{tree}`], { cwd: dir }).trim()) return [];
  const off = changed.filter((p) => entryAt(dir, head, p) !== entryAt(dir, merged, p));
  return off.length ? off : changed;
}

/** What stops one record from backing a claim, as lines. Empty: it does. Any file outside docs/evidence/ that differs
 * between the record's commit and the head counts as changed after the record, a declared artifact included. A
 * declared artifact the head holds must still hash as recorded; one the head lacks (an uncommitted output) is fine. */
function recordProblems(dir, head, r, claim) {
  const out = [];
  if (r.exit_code !== 0) out.push(`claim "${shown(claim)}": the record says exit ${r.exit_code} (${r.where})`);
  for (const [path, hash] of Object.entries(r.artifacts ?? {})) {
    if (entryAt(dir, head, path) === null) continue;
    const bytes = blobAt(dir, head, path);
    if (!bytes) out.push(`artifact ${shown(path)} of "${shown(claim)}": not a regular file at the head (${r.where})`);
    else if (sha256(bytes) !== hash) out.push(`artifact ${shown(path)} of "${shown(claim)}": hash at the head differs from the record (${r.where})`);
  }
  let changed = codeChanged(dir, r.sha, head);
  if (changed.length) changed = afterCatchUp(dir, head, r, claim, changed);
  if (changed.length) {
    const more = changed.length > SHOWN_FILES ? ` and ${changed.length - SHOWN_FILES} more` : "";
    out.push(`claim "${shown(claim)}": changed after its record at ${r.sha.slice(0, 12)} (${r.where}): ${shown(changed.slice(0, SHOWN_FILES).join(", "))}${more}`);
  }
  return out;
}

function verifyClaim(dir, head, records, claim) {
  const mine = records.filter((r) => r.command === claim && onBranch(dir, r.sha, head));
  if (!mine.length) {
    const off = records.some((r) => r.command === claim);
    return [`claim "${shown(claim)}": no record${off ? " at a commit on this branch" : ""}`];
  }
  const tries = mine.map((r) => ({ r, out: recordProblems(dir, head, r, claim) }));
  if (tries.some((t) => !t.out.length)) return [];
  // The record with the fewest problems, a pass first, says what is wrong.
  tries.sort((a, b) => a.out.length - b.out.length || (a.r.exit_code === 0 ? -1 : 1) - (b.r.exit_code === 0 ? -1 : 1));
  return tries[0].out;
}

function gitDir(opts) {
  const dir = realpathSync(opts["--dir"] ?? ".");
  return git(["rev-parse", "--show-toplevel"], { cwd: dir }).trim();
}

function resolveHead(dir, opts) {
  if (!SHA.test(opts["--sha"] ?? "")) throw new Usage("--sha <the head's full 40-character sha> is required");
  try {
    return git(["rev-parse", "--verify", `${opts["--sha"]}^{commit}`], { cwd: dir }).trim();
  } catch {
    throw new Usage(`${opts["--sha"]} is not a commit in this repository (fetch the head first)`);
  }
}

function verify(argv) {
  const opts = flags(argv, ["--repo", "--sha", "--body-file", "--dir"]);
  const [pr] = opts._;
  if (!/^[1-9]\d*$/.test(pr ?? "") || opts._.length !== 1 || !/^[\w.-]+\/[\w.-]+$/.test(opts["--repo"] ?? "")) {
    throw new Usage("usage: evidence.mjs verify <pr> --repo <owner>/<name> --sha <head> [--body-file <file>] [--dir <git dir>]");
  }
  const dir = gitDir(opts);
  const head = resolveHead(dir, opts);
  const body = opts["--body-file"] ? readFileSync(opts["--body-file"], "utf8") : JSON.parse(gh(`repos/${opts["--repo"]}/pulls/${pr}`)).body ?? "";
  const wanted = claims(body);
  const { records, problems } = loadRecords(dir, head);
  const failures = wanted.length ? [] : ["no `Checks:` list in the pull request body: nothing is claimed, so nothing can be verified"];
  for (const claim of wanted) failures.push(...verifyClaim(dir, head, records, claim));
  failures.push(...problems);
  if (failures.length) {
    console.log(`Evidence: fail @ ${head}\n${failures.map((f) => `  - ${f}`).join("\n")}`);
    return 1;
  }
  console.log(`Evidence: verified ${wanted.length} claim(s) @ ${head}`);
  return 0;
}

function mismatch(argv) {
  const opts = flags(argv, ["--gate", "--sha", "--dir"]);
  if (!opts["--gate"] || opts._.length) throw new Usage("usage: evidence.mjs mismatch --gate <record file> --sha <head> [--dir <git dir>]");
  const dir = gitDir(opts);
  const head = resolveHead(dir, opts);
  const gate = JSON.parse(readFileSync(opts["--gate"], "utf8"));
  if (!Array.isArray(gate?.commands)) throw new Usage("--gate: the file needs a commands list");
  const { records } = loadRecords(dir, head);
  const lines = [];
  for (const c of gate.commands.filter((x) => x?.result === "fail" && typeof x.command === "string")) {
    const liar = records.find((r) => r.command === c.command && r.exit_code === 0 && onBranch(dir, r.sha, head) && !recordProblems(dir, head, r, r.command).length);
    if (liar) lines.push(`  - "${shown(c.command)}": the record says exit 0 (${liar.where}), the gate's own run failed`);
  }
  if (!lines.length) {
    console.log("Evidence: no claim mismatch");
    return 0;
  }
  console.log(`send_back=claim-mismatch\n${lines.join("\n")}`);
  return 1;
}

export function main(argv) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === "run") return run(rest);
    if (cmd === "verify") return verify(rest);
    if (cmd === "mismatch") return mismatch(rest);
    throw new Usage("usage: evidence.mjs run|verify|mismatch (see the header of this file)");
  } catch (error) {
    console.error(`evidence.mjs: ${shown(error.message)}`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
