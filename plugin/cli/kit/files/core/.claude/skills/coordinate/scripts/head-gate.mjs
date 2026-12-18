#!/usr/bin/env node
// The one merge predicate (#2366): build, typecheck and an independent approval, all bound to the pull request's full
// current head sha. Both merge paths use this predicate.
//   node head-gate.mjs <pr> --repo <owner>/<name> --sha <sha> [--review-only]
// --review-only (#2457, the audit gates mode merge.mjs defaults to): checks are a periodic audit, never a merge gate, so
// no check result is read. Only the head, an approving review, request-changes, must-fix findings and conflicts count.
// The kit uses decision 2330-1's five build steps and a syntax check for each changed .js or .mjs file.
// Evidence must come from trusted PR comments. A required skip, failure, request for changes or must-fix
// finding at this head blocks. The check and review may share a comment.
// Exit 0: every part holds. 1: one doesn't, or something couldn't be read; each reason is listed. 2: a usage error.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { repoTrust, trustedAuthor } from "../../ask/scripts/github-records.mjs";
import { commandFor } from "./command-for.mjs";
import { checkProblem } from "./check-comment.mjs";
import { LINE_BODY } from "./insights-record.mjs";

const USAGE = "usage: head-gate.mjs <pr> --repo <owner>/<name> --sha <40-character lower-case sha> [--review-only]";
const NUMBER = /^[1-9]\d{0,9}$/;
const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._][A-Za-z0-9._-]*$/;
const GH_TIMEOUT_MS = 2 * 60 * 1000;
const KIT_BUILD = [
  "npm --prefix cli run bundle",
  "node scripts/sync-skills.mjs --check",
  "npm --prefix cli run bundle:check",
  "npm --prefix cli run versions:check",
  "npm --prefix cli run readme:check",
];
const JS = /\.(?:js|mjs)$/;
const NODE_CHECK = /^node --check /;
const APP_SCRIPT = /^(?:npm run|(?:pnpm|yarn|bun)(?: run)?|make) (build|typecheck|check)$/;
const TSC = /^(?:npx |pnpm exec )?tsc(?: [^;&|\r\n]+)?$/;

export const isKitRepo = (repo) => String(repo).toLowerCase() === "jsmigendevelopment/onrails";

/** The required step a command names, including the labels in older failed or skipped records. */
export function kindOf(name) {
  if (KIT_BUILD.includes(name) || name === "build") return "build";
  if (NODE_CHECK.test(name) || TSC.test(name) || name === "typecheck") return "typecheck";
  return APP_SCRIPT.exec(name)?.[1] ?? null;
}

/** Check and review records tied to this PR and its exact head. */
function recordsIn(body, pr, sha) {
  const out = [];
  for (const m of String(body).matchAll(LINE_BODY)) {
    try {
      const record = JSON.parse(m[1]);
      if (record?.pr === Number(pr) && record.sha === sha) out.push(record);
    } catch { /* not JSON, so not a record: the next line may be one */ }
  }
  return out;
}

/** The syntax check is one invocation per file. Quote paths that cannot be passed as a bare argument. */
function syntaxCommand(file) {
  const path = file.startsWith("-") ? "./" + file : file;
  const arg = /^[\w./-]+$/.test(path) ? path : "'" + path.replaceAll("'", "'\\''") + "'";
  return "node --check " + arg;
}

/** Why a check record doesn't show build and typecheck passing, or null. */
function checkRecordProblem(record, { changedFiles, kit }) {
  if (record.state !== "success") return `its state is ${record.state}`;
  const commands = Array.isArray(record.commands) ? record.commands : [];
  const bad = commands.filter((c) => kindOf(c?.name) && c.result !== "pass");
  if (bad.length) return bad.map((c) => `${kindOf(c.name)} \`${c.name}\` was ${c.result ?? "not recorded"}`).join(", ");
  const passed = new Set(commands.filter((c) => c?.result === "pass").map((c) => c.name));
  if (kit) {
    const missingBuild = KIT_BUILD.filter((name) => !passed.has(name));
    if (missingBuild.length) return "missing passing kit build steps: " + missingBuild.join(", ");
    if (!Array.isArray(changedFiles)) return "the changed JavaScript files couldn't be listed";
    const missingSyntax = changedFiles.filter((file) => JS.test(file) && !passed.has(syntaxCommand(file)));
    if (missingSyntax.length) return "missing passing syntax checks: " + missingSyntax.join(", ");
    return null;
  }
  const app = [...passed].filter((name) => name !== "build" && name !== "typecheck").map(kindOf);
  if (app.includes("check")) return null; // The generated project's check contract includes both steps.
  if (!app.includes("build")) return "it lists no build command";
  if (!app.includes("typecheck")) return "it lists no typecheck command";
  return null;
}

const firstLine = (body) => String(body ?? "").split(/\r?\n/)[0];
const unedited = (c) => typeof c.created_at === "string" && c.updated_at === c.created_at;

/**
 * The predicate. `head` is GitHub's current head sha of the pull request, `comments` its issue comments, `trusted(c)`
 * whether a comment's author is trusted. Returns every reason it can't merge at `sha`; an empty list means it can.
 * `checks: false` reads no check result (#2457); `mergeable: false` (GitHub saw a conflict) always blocks.
 */
export function headGate({ pr, sha, head, comments, trusted, changedFiles, kit = true, checks = true, mergeable }) {
  if (!checks) return reviewGate({ pr, sha, head, comments, trusted, mergeable });
  const why = [];
  if (head !== sha) why.push(`the pull request's head is ${SHA.test(head ?? "") ? head : "unreadable"}, not ${sha}: evidence for an old head never counts`);
  if (mergeable === false) why.push("GitHub reports a merge conflict with the base branch");
  let checked = false;
  let approved = false;
  const edited = new Set();
  const fail = new RegExp(`^Checks: fail @ ${sha}(?=\\s|$)`, "m");
  const changes = new RegExp(`^Code review: request changes @ ${sha}\\s*$`);
  for (const c of comments) {
    if (!trusted(c)) continue;
    const body = String(c.body ?? "");
    const first = firstLine(body);
    if (fail.test(body)) why.push(`trusted comment ${c.id} says Checks: fail @ ${sha}`);
    if (changes.test(first)) why.push(`comment ${c.id} requests changes @ ${sha}`);
    const fresh = unedited(c);
    if (!fresh && first === `Checks: pass @ ${sha}`) edited.add(c.id);
    for (const record of recordsIn(body, pr, sha)) {
      if (record.kind === "review" && (record.verdict === "changes" || Number(record.must) > 0)) {
        why.push(`comment ${c.id}'s review record requests changes or counts ${record.must} must-fix finding(s)`);
      }
      if (record.kind !== "check") continue;
      const problem = checkRecordProblem(record, { changedFiles, kit });
      if (problem) why.push(`comment ${c.id}'s check record for ${sha}: ${problem}`);
      else if (!checkProblem(body, record)) {
        if (fresh) checked = true;
        else edited.add(c.id);
      }
    }
    if (fresh && first === `Code review: approve @ ${sha}`) approved = true;
  }
  if (!checked) {
    const detail = edited.size ? ` (comment ${[...edited].join(", ")} has that line but was edited)` : "";
    why.push(`no trusted, unedited \`Checks: pass @ ${sha}\` comment carries a check record with build and typecheck passing${detail}`);
  }
  if (!approved) why.push(`no trusted, unedited \`Code review: approve @ ${sha}\` comment`);
  return why;
}

/** The audit-mode predicate (#2457): the head, conflicts, the review verdict and request-changes. No check result. */
function reviewGate({ pr, sha, head, comments, trusted, mergeable }) {
  const why = [];
  if (head !== sha) why.push(`the pull request's head is ${SHA.test(head ?? "") ? head : "unreadable"}, not ${sha}: a review of an old head never counts`);
  if (mergeable === false) why.push("GitHub reports a merge conflict with the base branch");
  const changes = new RegExp(`^Code review: request changes @ ${sha}\\s*$`);
  let approved = false;
  for (const c of comments) {
    if (!trusted(c)) continue;
    const first = firstLine(c.body);
    if (changes.test(first)) why.push(`comment ${c.id} requests changes @ ${sha}`);
    for (const record of recordsIn(c.body, pr, sha)) {
      if (record.kind === "review" && (record.verdict === "changes" || Number(record.must) > 0)) {
        why.push(`comment ${c.id}'s review record requests changes or counts ${record.must} must-fix finding(s)`);
      }
    }
    if (unedited(c) && first === `Code review: approve @ ${sha}`) approved = true;
  }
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

function parse([pr, ...args]) {
  const reviewOnly = args.at(-1) === "--review-only";
  const rest = reviewOnly ? args.slice(0, -1) : args;
  const opts = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!["--repo", "--sha"].includes(rest[i]) || rest[i] in opts || i + 1 >= rest.length) return null;
    opts[rest[i]] = rest[i + 1];
  }
  if (!NUMBER.test(pr ?? "") || !REPO.test(opts["--repo"] ?? "") || !SHA.test(opts["--sha"] ?? "")) return null;
  return { pr, repo: opts["--repo"], sha: opts["--sha"], checks: !reviewOnly };
}

function listChangedFiles(path, total) {
  const files = JSON.parse(gh("--paginate", "--slurp", `${path}/files?per_page=100`)).flat();
  const names = new Set(files.map((file) => file?.filename));
  if (files.length !== total || names.size !== total || files.some((file) => !file?.filename || !file.status)) {
    throw new Error(`GitHub listed ${names.size} of ${total} changed files or returned incomplete file data`);
  }
  return files.filter((file) => file.status !== "removed").map((file) => file.filename);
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
    const path = `repos/${opts.repo}/pulls/${opts.pr}`;
    const pull = JSON.parse(gh(path));
    const head = pull?.head?.sha;
    const kit = isKitRepo(opts.repo);
    const changedFiles = opts.checks && kit && head === opts.sha ? listChangedFiles(path, pull.changed_files) : [];
    const comments = JSON.parse(gh("--paginate", "--slurp", `repos/${opts.repo}/issues/${opts.pr}/comments?per_page=100`)).flat();
    why = headGate({ ...opts, head, changedFiles, kit, comments, mergeable: pull?.mergeable, trusted: (c) => trustedAuthor(c, trust) });
  } catch (error) {
    process.stdout.write(`head-gate: couldn't read #${opts.pr}, its files, comments or ${opts.repo}'s owner, so it can't merge: ${error.message}\n`);
    return 1;
  }
  const lines = why.length
    ? [`head-gate: #${opts.pr} can't merge at ${opts.sha}:`, ...why.map((w) => `- ${w}`)]
    : [`head-gate: #${opts.pr} @ ${opts.sha}: head current, ${opts.checks ? "build and typecheck passed, " : "no conflict, "}review approved.`];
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
