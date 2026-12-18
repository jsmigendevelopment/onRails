#!/usr/bin/env node
// Every record a pull request still lacks, in one run (#1740), so a missing record never shows up one check at a time.
//   node missing-records.mjs <pr> --repo <owner>/<name> --sha <sha> [--after-gate [--coordination <n>]]
// From your checkout of main, it runs main's own record checks as child processes, each with the arguments `coordinate`
// gives it: own-branch.mjs, pr-size.mjs (without --record), evidence.mjs verify, pr-rules.mjs, agent-files.mjs gate and
// insights.mjs has-records. It runs every one, even after a failure, and prints one list: each check, its exit code and
// the lines it printed, as it printed them, with control characters shown escaped, and past 60 lines or 1,000 characters
// a line, what it left out. It changes no check, runs no test, no install and nothing from the head, writes no record,
// posts nothing and marks nothing.
// A list, never a check's pass: the checks and the gate still run as `coordinate` step 6.1 says.
// Before the gate (the default), a missing `check` record is the gate's to write: has-records missing only that shows
// as "comes from the gate" and doesn't fail the run. --after-gate counts it like any other. has-records reads only this
// checkout, so each missing job or review record it names carries the harvest note.
// --after-gate also runs merge-hold.mjs (#1892), with --coordination if given: a hold on the coordination issue that no
// later comment lifted fails the run. Its lines show even when it passes, so a comment it didn't read is listed.
// --after-gate also runs head-gate.mjs (#2366), the one merge predicate: the pull request's current head is <sha>, and
// trusted, unedited comments at <sha> show build and typecheck passed (a skip blocks) and an approving review.
// Fail-closed: a check that is missing, can't start, crashes, is killed or times out counts as failed.
// Exit 0: every check exited 0. 1: any check didn't. 2: a usage error, and no check ran.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const USAGE = "usage: missing-records.mjs <pr> --repo <owner>/<name> --sha <40-character lower-case sha> [--after-gate [--coordination <n>]]";
const PR = /^[1-9]\d{0,9}$/;
const SHA = /^[0-9a-f]{40}$/;
// Neither part may start with "-", so no value reaches a child as an option.
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._][A-Za-z0-9._-]*$/;
const TIMEOUT_MS = 10 * 60 * 1000;
const MAX_OUTPUT = 16 * 1024 * 1024;
// A flood from one check can't bury the others' lines or the summary: past these, the list says what it left out.
const MAX_LINES = 60;
const MAX_CHARS = 1000;
// C0 and C1 controls, DEL, and the invisible and direction marks that can hide or reorder a line.
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/gu;

/** The arguments, or null for anything else: an unknown, repeated or missing flag, or a value of the wrong shape. */
function parse(argv) {
  const [pr, ...rest] = argv;
  const opts = { afterGate: false };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--after-gate" && !opts.afterGate) opts.afterGate = true;
    else if (["--repo", "--sha", "--coordination"].includes(arg) && !(arg in opts) && i + 1 < rest.length) opts[arg] = rest[++i];
    else return null;
  }
  if (!PR.test(pr ?? "") || !REPO.test(opts["--repo"] ?? "") || !SHA.test(opts["--sha"] ?? "")) return null;
  const coordination = opts["--coordination"];
  if (coordination !== undefined && (!opts.afterGate || !PR.test(coordination))) return null;
  return { pr, repo: opts["--repo"], sha: opts["--sha"], afterGate: opts.afterGate, coordination };
}

/** The checks, in `coordinate`'s order, each with the arguments its step gives it. */
function checks({ pr, repo, sha, afterGate, coordination }) {
  const hold = { name: "merge-hold.mjs", script: "merge-hold.mjs", always: true,
    args: [pr, "--repo", repo, ...(coordination ? ["--coordination", coordination] : [])] };
  return [
    { name: "own-branch.mjs", script: "own-branch.mjs", args: [pr, "--repo", repo] },
    { name: "pr-size.mjs", script: "pr-size.mjs", args: [pr, "--repo", repo] },
    { name: "evidence.mjs verify", script: "evidence.mjs", args: ["verify", pr, "--repo", repo, "--sha", sha] },
    { name: "pr-rules.mjs", script: "pr-rules.mjs", args: [pr, "--repo", repo, "--head", sha] },
    { name: "agent-files.mjs gate", script: "agent-files.mjs", args: ["gate", pr, "--repo", repo, "--head", sha] },
    { name: "insights.mjs has-records", script: "insights.mjs", args: ["has-records", "--pr", pr, "--sha", sha] },
    ...(afterGate ? [hold, { name: "head-gate.mjs", script: "head-gate.mjs", always: true, args: [pr, "--repo", repo, "--sha", sha] }] : []),
  ];
}

/** One check's run: its exit code, why it couldn't finish (or null), and its output lines, stdout then stderr. */
function run({ script, args }) {
  const path = join(HERE, script);
  if (!existsSync(path)) return { status: null, why: `can't start: ${script} isn't next to this script`, lines: [] };
  const r = spawnSync(process.execPath, [path, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT });
  const lines = [r.stdout, r.stderr].flatMap((text) => (text ?? "").split(/\r?\n/)).filter((line) => line !== "");
  if (r.error) return { status: r.status, why: `can't finish: ${r.error.code ?? r.error.message}`, lines };
  if (r.signal) return { status: r.status, why: `killed by ${r.signal}`, lines };
  return { status: r.status, why: null, lines };
}

/** has-records' missing kinds, read from its own lines for this pull request and sha. */
function missingKinds(lines, { pr, sha }) {
  const own = new RegExp(`^insights: #${pr} @ ${sha}: no (\\S+) record\\.`);
  return lines.map((line) => own.exec(line)?.[1]).filter(Boolean);
}

/** pass, gate (only the gate's check record is missing, before the gate) or fail. Anything unclear is fail. */
function verdict(check, result, opts) {
  if (result.why === null && result.status === 0) return "pass";
  if (check.script !== "insights.mjs" || opts.afterGate || result.why !== null || result.status !== 1) return "fail";
  const kinds = missingKinds(result.lines, opts);
  return kinds.length > 0 && kinds.every((kind) => kind === "check") ? "gate" : "fail";
}

const shown = (line) => line.replace(HIDDEN, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);

/** The lines to print for one check: its heading, then its own lines indented, each job or review gap with the note. */
function report(check, result, state, opts) {
  const code = result.status === null ? "no exit code" : `exit ${result.status}`;
  const head = { pass: "pass", gate: "comes from the gate: the gate writes the check record", fail: "FAIL" }[state];
  const out = [`- ${check.name}: ${head} (${code}${result.why ? `, ${result.why}` : ""})`];
  if (state === "pass" && !check.always) return out;
  const harvest = `insights.mjs harvest --pr ${opts.pr} --repo ${opts.repo}`;
  for (const line of result.lines.slice(0, MAX_LINES)) {
    const cut = line.length > MAX_CHARS ? ` [cut: ${line.length - MAX_CHARS} more characters]` : "";
    out.push(`    | ${shown(line.slice(0, MAX_CHARS))}${cut}`);
    const kind = check.script === "insights.mjs" ? missingKinds([line], opts)[0] : undefined;
    if (kind === "job" || kind === "review") {
      out.push(`    note: if the record is on the pull request, run \`${harvest}\`, then this again. Never start a second review for it.`);
    }
  }
  const more = result.lines.length - MAX_LINES;
  if (more > 0) out.push(`    [${more} more lines not shown: run ${check.name} alone to read them all]`);
  return out;
}

const opts = parse(process.argv.slice(2));
if (!opts) {
  process.stderr.write(`missing-records: ${USAGE}\n`);
  process.exit(2);
}
const when = opts.afterGate ? "after the gate" : "before the gate";
const lines = [`missing-records: #${opts.pr} @ ${opts.sha}, ${when}. A list, never a check's pass.`];
const failed = [];
let fromGate = false;
const all = checks(opts);
for (const check of all) {
  const result = run(check);
  const state = verdict(check, result, opts);
  if (state === "fail") failed.push(check.name);
  fromGate ||= state === "gate";
  lines.push(...report(check, result, state, opts));
}
if (failed.length) {
  lines.push(`Missing: ${failed.length} of ${all.length} checks failed (${failed.join(", ")}). Fix every one in one round, then run this again.`);
} else {
  const gate = fromGate ? ", but for the check record the gate writes" : "";
  lines.push(`Nothing missing${gate}. Still run each check and the gate as written: this list is never a check's pass.`);
}
process.stdout.write(`${lines.join("\n")}\n`);
// exitCode, not exit(): a write to a pipe is asynchronous, and exit() would drop what is still queued past 64 KiB.
process.exitCode = failed.length ? 1 : 0;
