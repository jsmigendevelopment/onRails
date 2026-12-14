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
//     A body with no `Checks:` list passes only a records-only head (#2045): every commit it has that
//     refs/remotes/origin/main lacks adds only valid insights records, or is a clean catch-up merge of main
//     (evidence-records-only.mjs). Else it fails, as before.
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
import { claims } from "./evidence-claims.mjs";
import { blobs, entries, forget, history, known, literal, once, rawBatch, sizes } from "./evidence-reads.mjs";
import { INSIGHTS, recordsOnly } from "./evidence-records-only.mjs";
import { merge } from "./insights-carry.mjs";
import { CAP, recordProblem } from "./insights-land.mjs";
import { git } from "./pr-size-trust.mjs";

const VERSION = 1;
const SHA = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
// The only files that may change between a record's commit and the head: no code can hide under docs/evidence/.
const EVIDENCE = /^docs\/evidence\/(\d+)\/([0-9a-f]{40})\.jsonl$/;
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

// The `Checks:` reader lives in evidence-claims.mjs (#1990); callers and tests still import claims() from here.
export { claims };
// The insights record pattern lives in evidence-records-only.mjs (#2045); tests still read it from here.
export { INSIGHTS };

const gitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !UNSAFE_ENV.test(k)));
const ancestors = new Map();
// A commit `rev-list <head>` lists is an ancestor of the head (#2053): one process for all of them. Any other is asked
// of merge-base, which also peels a tag and answers where rev-list can't.
const onBranch = (dir, sha, head) => {
  if (history(dir, head).has(sha)) return true;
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
/** The size and content checks of addedRecord() for one blob, each read by its own git process. */
function validRecordBlob(dir, { oid, path }) {
  if (Number(git(["cat-file", "-s", oid], { cwd: dir }).trim()) > CAP) return false;
  const r = spawnSync("git", ["-C", dir, "cat-file", "blob", oid], { env: gitEnv(), maxBuffer: 2 * CAP });
  return r.status === 0 && recordProblem(path, r.stdout) === null;
}
/** The changes that are finish records a builder added after its evidence (#1638): a path the record's commit lacks,
 * with a record's exact name, a plain 100644 file at the head, at most CAP bytes (sized before it is read) and a valid
 * record. A modified or deleted record, a link, a submodule, an executable or any other name stays a change. The blobs
 * are sized and read in one batch each (#2053); a blob the batch didn't answer for is read alone, as before. */
function addedRecords(dir, sha, list) {
  const fresh = list.filter((c) => INSIGHTS.test(c.path) && c.status === "A" && c.mode === "100644" && entryAt(dir, sha, c.path, "docs/insights") === null);
  const key = (c) => `record\0${dir}\0${c.path}\0${c.oid}`;
  const todo = [...new Set(fresh.filter((c) => !known(key(c))).map((c) => c.oid))];
  const sized = sizes(dir, todo);
  const small = todo.filter((oid) => sized.get(oid)?.type === "blob" && sized.get(oid).size <= CAP);
  const read = blobs(small, rawBatch(dir, gitEnv(), small.length * (CAP + 128) + 1024));
  return new Set(fresh.filter((c) => once(key(c), () => {
    const size = sized.get(c.oid);
    if (size?.type === "blob" && size.size > CAP) return false;
    const bytes = read.get(c.oid);
    return bytes && bytes.length === size.size ? recordProblem(c.path, bytes) === null : validRecordBlob(dir, c);
  })));
}

/** Each path that differs between `from` and `to`, with its status and its mode and blob at `to`. No rename pairing:
 * a rename is a delete and an add. */
function changes(dir, from, to) {
  const parts = git(["diff", "--raw", "-z", "--no-renames", "--no-abbrev", from, to], { cwd: dir }).split("\0");
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, mode, , oid, status] = parts[i].slice(1).split(" ");
    out.push({ status, mode, oid, path: parts[i + 1] });
  }
  return out;
}

/** Files that differ between `sha` and the head and are neither evidence files nor insights records added since. Once
 * per pair of commits (#2053): many records share a commit, and a catch-up head asks again for its first parent. */
function codeChanged(dir, sha, head) {
  return once(`changed\0${dir}\0${sha}\0${head}`, () => {
    const all = changes(dir, sha, head);
    const added = addedRecords(dir, sha, all.filter((c) => !EVIDENCE.test(c.path)));
    return all.filter((c) => !EVIDENCE.test(c.path) && !added.has(c)).map((c) => c.path);
  });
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
  const listed = git(["ls-tree", "-r", "-z", head, "--", "docs/evidence"], { cwd: dir }).split("\0").filter(Boolean);
  // Every record file is read in one batch (#2053); one the batch didn't answer for is read alone, as before.
  const oids = listed.map((e) => /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]*)$/.exec(e)).filter((m) => m && EVIDENCE.test(m[3]) && FILE_MODES.has(m[1])).map((m) => m[2]);
  const batch = blobs([...new Set(oids)], (input) => {
    try {
      return { status: 0, stdout: git(["cat-file", "--batch"], { cwd: dir, input: Buffer.from(input), encoding: "buffer" }) };
    } catch (error) {
      // Only a speed-up: a failed batch reads each file alone below, and that read reports the failure.
      return { status: error.status ?? 1 };
    }
  });
  for (const entry of listed) {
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
    const content = batch.has(oid) ? batch.get(oid).toString("utf8") : git(["cat-file", "blob", oid], { cwd: dir });
    content.split("\n").forEach((text, i) => {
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

/** `<mode> <oid>` of a path at a commit, or null when the commit has no such file. A literal path is looked up in one
 * listing of `rev` under `prefix`, shared by every path (#2053); any other is asked of ls-tree alone, as before. */
function entryAt(dir, rev, path, prefix = "") {
  if (literal(path)) return entries(dir, rev, prefix).get(path) ?? null;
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
  // The head's parents, main's history and the merge are the same for every record: each is read once (#2053).
  const parents = once(`parents\0${dir}\0${head}`, () => git(["rev-list", "--parents", "-n", "1", head], { cwd: dir }).trim().split(" ").slice(1));
  if (parents.length !== 2) return changed;
  const [branch, main] = parents;
  if (!once(`onMain\0${dir}\0${main}`, () => onMain(dir, main)) || onBranch(dir, main, branch)) return changed;
  // carry's merge: merge-tree where git has --write-tree, else a throwaway clone with main's attributes. A conflict or
  // a failure has no tree: no catch-up.
  const merged = once(`merge\0${dir}\0${branch}\0${main}`, () => merge(dir, branch, main).tree);
  if (!merged || !onBranch(dir, r.sha, branch) || problemsOf(dir, branch, r, claim).length) return changed;
  if (merged === once(`tree\0${dir}\0${head}`, () => git(["rev-parse", `${head}^{tree}`], { cwd: dir }).trim())) return [];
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

/** recordProblems(), once per record, head and claim in a run. `where` names one record line at the run's head. */
const problemsOf = (dir, head, r, claim) => once(`problems\0${dir}\0${head}\0${claim}\0${r.where}`, () => recordProblems(dir, head, r, claim));

function verifyClaim(dir, head, records, claim) {
  const mine = records.filter((r) => r.command === claim && onBranch(dir, r.sha, head));
  if (!mine.length) {
    const off = records.some((r) => r.command === claim);
    return [`claim "${shown(claim)}": no record${off ? " at a commit on this branch" : ""}`];
  }
  // #2053: the claim passes when any record backs it, whatever the order, so the ones that can are tried first and the
  // first that backs it ends the search. A record that says exit 0 can; those at the branch's own commits, newest first,
  // come before main's older ones. With none, every record is checked and reported exactly as before.
  const place = history(dir, head, true);
  const rank = (r) => place.get(r.sha) ?? Number.MAX_SAFE_INTEGER;
  const can = mine.filter((r) => r.exit_code === 0).sort((a, b) => rank(a) - rank(b));
  if (can.some((r) => !problemsOf(dir, head, r, claim).length)) return [];
  const tries = mine.map((r) => ({ r, out: problemsOf(dir, head, r, claim) }));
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
  forget();
  const dir = gitDir(opts);
  const head = resolveHead(dir, opts);
  const body = opts["--body-file"] ? readFileSync(opts["--body-file"], "utf8") : JSON.parse(gh(`repos/${opts["--repo"]}/pulls/${pr}`)).body ?? "";
  const wanted = claims(body);
  const { records, problems } = loadRecords(dir, head);
  // A records-only pull request has nothing to claim (#2045). One with a `Checks:` list is verified as any other.
  const only = !wanted.length && recordsOnly(dir, head);
  const failures = wanted.length || only ? [] : ["no `Checks:` list in the pull request body: nothing is claimed, so nothing can be verified"];
  for (const claim of wanted) failures.push(...verifyClaim(dir, head, records, claim));
  failures.push(...problems);
  if (failures.length) {
    console.log(`Evidence: fail @ ${head}\n${failures.map((f) => `  - ${f}`).join("\n")}`);
    return 1;
  }
  console.log(only ? `Evidence: records-only pull request, nothing to claim @ ${head}` : `Evidence: verified ${wanted.length} claim(s) @ ${head}`);
  return 0;
}

function mismatch(argv) {
  const opts = flags(argv, ["--gate", "--sha", "--dir"]);
  if (!opts["--gate"] || opts._.length) throw new Usage("usage: evidence.mjs mismatch --gate <record file> --sha <head> [--dir <git dir>]");
  forget();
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
