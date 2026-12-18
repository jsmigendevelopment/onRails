#!/usr/bin/env node
// The one merge predicate (#2366): build, typecheck and an independent approval, all bound to the pull request's full
// current head sha. missing-records.mjs --after-gate runs it, so merge.mjs can't merge without it.
//   node head-gate.mjs <pr> --repo <owner>/<name> --sha <sha>
// Over REST it reads the pull request's head and its comments. Only trusted authors count (trust.mjs's list and the
// repo owner); an outside comment's text is never read. headGate() is the rule itself, exported so any other merge
// path (the merge sweep of #2348) checks the same thing. It merges when every part holds:
// - the head: GitHub's current head of the pull request is exactly <sha>. A moved head blocks.
// - the checks: a trusted, unedited comment whose first line is exactly `Checks: pass @ <sha>` carries the gate's
//   `check` record for <sha> (the onrails-insights line mark-check.mjs writes), with state success, at least one build
//   command and at least one typecheck command, and each of those `pass`. A `Checks: pass` with no record counts for
//   nothing: prose can't show what ran.
// - no failure: no trusted `Checks: fail @ <sha>` line, and no trusted check record for <sha> anywhere with state
//   failure or a build or typecheck command that is `fail` or `skipped`. A skip blocks whatever the header says.
// - the review: a trusted, unedited comment whose first line is exactly `Code review: approve @ <sha>`, for every pull
//   request (UI-only ones too), and no trusted `Code review: request changes @ <sha>` first line. An approval whose own
//   review record counts a must-fix finding (`must` above 0) is an unresolved finding, and blocks.
// Build and typecheck are named as decision 2330-1 maps them: build is `build`, the CLI bundle, the skill sync check,
// and the bundle, versions and README checks; typecheck is `typecheck`, `tsc` or `node --check`. Any other command
// (a test suite, a step on a machine this run can't reach) may be skipped: it is outside this predicate.
// Exit 0: every part holds. 1: one doesn't, or something couldn't be read; each reason is listed. 2: a usage error.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { repoTrust, trustedAuthor } from "../../ask/scripts/github-records.mjs";
import { commandFor } from "./command-for.mjs";
import { LINE_BODY } from "./insights-record.mjs";

const USAGE = "usage: head-gate.mjs <pr> --repo <owner>/<name> --sha <40-character lower-case sha>";
const NUMBER = /^[1-9]\d{0,9}$/;
const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._][A-Za-z0-9._-]*$/;
const GH_TIMEOUT_MS = 2 * 60 * 1000;
const BUILD = /\bbuild\b|\bbundle\b|sync-skills\.mjs --check|\bversions:check\b|\breadme:check\b/;
const TYPECHECK = /\btypecheck\b|\btsc\b|^node (?:--input-type=\S+ )?--check\b/;

/** "build", "typecheck", or null for a command outside the predicate. */
export function kindOf(name) {
  const text = String(name);
  if (TYPECHECK.test(text)) return "typecheck";
  return BUILD.test(text) ? "build" : null;
}

/** Every onrails-insights record of `kind` for `sha` in a comment's text. */
function recordsIn(body, kind, sha) {
  const out = [];
  for (const m of String(body).matchAll(LINE_BODY)) {
    try {
      const record = JSON.parse(m[1]);
      if (record?.kind === kind && record.sha === sha) out.push(record);
    } catch { /* not JSON, so not a record: the next line may be one */ }
  }
  return out;
}

/** Why a check record doesn't show build and typecheck passing, or null. */
export function checkRecordProblem(record) {
  if (record.state !== "success") return `its state is ${record.state}`;
  const commands = Array.isArray(record.commands) ? record.commands : [];
  const bad = commands.filter((c) => kindOf(c?.name) && c.result !== "pass");
  if (bad.length) return bad.map((c) => `${kindOf(c.name)} \`${c.name}\` was ${c.result ?? "not recorded"}`).join(", ");
  for (const kind of ["build", "typecheck"]) {
    if (!commands.some((c) => kindOf(c?.name) === kind)) return `it lists no ${kind} command`;
  }
  return null;
}

const firstLine = (body) => String(body ?? "").split(/\r?\n/)[0];
const unedited = (c) => typeof c.created_at === "string" && c.updated_at === c.created_at;

/**
 * The predicate. `head` is GitHub's current head sha of the pull request, `comments` its issue comments, `trusted(c)`
 * whether a comment's author is trusted. Returns every reason it can't merge at `sha`; an empty list means it can.
 */
export function headGate({ sha, head, comments, trusted }) {
  const why = [];
  if (head !== sha) why.push(`the pull request's head is ${SHA.test(head ?? "") ? head : "unreadable"}, not ${sha}: evidence for an old head never counts`);
  let checked = false;
  let approved = false;
  for (const c of comments) {
    if (!trusted(c)) continue;
    const body = String(c.body ?? "");
    const first = firstLine(body);
    if (new RegExp(`^Checks: fail @ ${sha}`, "m").test(body)) why.push(`comment ${c.id} says Checks: fail @ ${sha}`);
    if (new RegExp(`^Code review: request changes @ ${sha}\\s*$`).test(first)) why.push(`comment ${c.id} requests changes @ ${sha}`);
    const pass = first === `Checks: pass @ ${sha}`;
    for (const record of recordsIn(body, "check", sha)) {
      const problem = checkRecordProblem(record);
      if (problem) why.push(`comment ${c.id}'s check record for ${sha}: ${problem}`);
      else if (pass && unedited(c)) checked = true;
    }
    if (first !== `Code review: approve @ ${sha}` || !unedited(c)) continue;
    const open = recordsIn(body, "review", sha).filter((r) => Number(r.must) > 0);
    if (open.length) why.push(`comment ${c.id} approves but its review record counts ${open[0].must} must-fix finding(s)`);
    else approved = true;
  }
  if (!checked) why.push(`no trusted, unedited \`Checks: pass @ ${sha}\` comment carries a check record with build and typecheck passing`);
  if (!approved) why.push(`no trusted, unedited \`Code review: approve @ ${sha}\` comment`);
  return why;
}

/** `gh api` by gh's full path on PATH, never one in the checkout. Its text; throws with gh's own last line. */
function gh(...args) {
  const how = commandFor("gh", ["api", ...args]);
  if (how.why) throw new Error(how.why);
  try {
    return execFileSync(how.file, how.args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: how.env, windowsVerbatimArguments: how.verbatim, timeout: GH_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    throw new Error(String(error.stderr || error.message).trim().split("\n").at(-1));
  }
}

function parse([pr, ...rest]) {
  const opts = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!["--repo", "--sha"].includes(rest[i]) || rest[i] in opts || i + 1 >= rest.length) return null;
    opts[rest[i]] = rest[i + 1];
  }
  if (!NUMBER.test(pr ?? "") || !REPO.test(opts["--repo"] ?? "") || !SHA.test(opts["--sha"] ?? "")) return null;
  return { pr, repo: opts["--repo"], sha: opts["--sha"] };
}

export function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    process.stderr.write(`head-gate: ${USAGE}\n`);
    return 2;
  }
  let why;
  try {
    const trust = repoTrust(opts.repo, gh);
    const head = JSON.parse(gh(`repos/${opts.repo}/pulls/${opts.pr}`))?.head?.sha;
    const comments = JSON.parse(gh("--paginate", "--slurp", `repos/${opts.repo}/issues/${opts.pr}/comments?per_page=100`)).flat();
    why = headGate({ sha: opts.sha, head, comments, trusted: (c) => trustedAuthor(c, trust) });
  } catch (error) {
    process.stdout.write(`head-gate: couldn't read #${opts.pr}, its comments or ${opts.repo}'s owner, so it can't merge: ${error.message}\n`);
    return 1;
  }
  const lines = why.length
    ? [`head-gate: #${opts.pr} can't merge at ${opts.sha}:`, ...why.map((w) => `- ${w}`)]
    : [`head-gate: #${opts.pr} @ ${opts.sha}: head current, build and typecheck passed, review approved.`];
  process.stdout.write(`${lines.join("\n")}\n`);
  return why.length ? 1 : 0;
}

/** True when node started this file, also through a symlink (as mark-check.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
