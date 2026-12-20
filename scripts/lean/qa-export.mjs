#!/usr/bin/env node
// #3057 slice 3 (for #2482): QA proof for "ready to try" notices read from saved GitHub REST comment exports instead of
// hand-copied records. Each saved issue thread (`gh api repos/O/R/issues/N/comments`) is checked against the supplied
// project; each trusted, verified comment whose first line is a QA result ("QA: pass|fail @ <full sha>", as qa-result.mjs
// posts it) becomes one qa-days.mjs record stamped with the comment's created_at, and qaDays then judges every available
// notice with only the records that existed at its own instant. Offline: it reads the one file it is given; trust comes
// from this checkout (the origin's owner and the approved accounts, github-records.mjs's checkoutTrust), never the input.
//   node scripts/lean/qa-export.mjs [--json] <input.json>
//   e.g. node scripts/lean/qa-export.mjs --json /tmp/qa-export.json
// Input: { "cut": "<ISO UTC>", "project": "owner/name",
//          "notices": [ { "issue": 12, "sha": "<full sha>", "at": "<ISO UTC>" } ],
//          "threads": [ { "issue": 12, "comments": [ <REST issue comment: user, body, created_at, issue_url, ...> ] } ] }
// Each "comments" list may also be `--paginate --slurp` pages (a list of lists).
// A comment counts only when its issue_url names the supplied project and its own thread's issue (else unlinked), its
// author is approved (else untrusted) and trust.mjs verifies its text from the comment's own edit data, as edit-data.mjs
// saves it (else withheld). Only its first line is read; a first line that is not a QA result is "other".
// A notice is unavailable, and kept out of every count below it, when no comments were saved for its issue (unsaved),
// or a withheld comment of the project was posted at or before its instant (withheld: that comment may be its proof).
// Output holds counts only: no project, issue numbers, SHAs or comment text. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkoutTrust, trustedAuthor, trustedText } from "../../.agents/skills/ask/scripts/github-records.mjs";
import { format as formatDays, qaDays } from "./qa-days.mjs";

const USAGE = "usage: qa-export.mjs [--json] <input.json>";
const COMMENT_KINDS = ["qa", "other", "untrusted", "unlinked", "withheld"];
const NOTICE_REASONS = ["unsaved", "withheld"];
// qa-coverage.mjs's record line; anything else on a first line is not a QA result.
const QA_LINE = /^QA: (pass|fail) @ [0-9a-f]{40}$/;
const SHA = /^[0-9a-f]{40}$/;
// A REST comment's issue_url: .../repos/<owner>/<name>/issues/<number>
const ISSUE_URL = /\/repos\/([^/\s]+\/[^/\s]+)\/issues\/(\d+)$/;

class InputError extends Error {}

// qa-days.mjs's UTC form, checked here so a refusal names this input's field.
const isUtc = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/.test(value);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const slug = (value) => (typeof value === "string" && /^[^/\s]+\/[^/\s]+$/.test(value) ? value.toLowerCase() : null);
const isNumber = (value) => Number.isSafeInteger(value) && value > 0;

function list(value, where) {
  if (!Array.isArray(value)) throw new InputError(`${where}: expected a list`);
  return value.flat();
}

/** True when a comment's issue_url names this project and issue. */
function linked(comment, project, issue) {
  const m = typeof comment.issue_url === "string" ? ISSUE_URL.exec(comment.issue_url) : null;
  return Boolean(m) && m[1].toLowerCase() === project && Number(m[2]) === issue;
}

function parseNotices(value) {
  return list(value, "notices").map((n, i) => {
    const where = `notices[${i}]`;
    if (!isObject(n)) throw new InputError(`${where}: expected an object`);
    if (!isNumber(n.issue)) throw new InputError(`${where}.issue: expected an issue number`);
    if (typeof n.sha !== "string" || !SHA.test(n.sha)) throw new InputError(`${where}.sha: expected a full 40-character sha`);
    if (!isUtc(n.at)) throw new InputError(`${where}.at: expected an ISO UTC time ending in Z`);
    return { issue: n.issue, sha: n.sha, at: n.at };
  });
}

/** Sort each saved comment into one kind; QA comments become qaDays records. */
function readThreads(value, project, trust) {
  const comments = Object.fromEntries(COMMENT_KINDS.map((k) => [k, 0]));
  const records = [];
  const withheldAt = [];
  const saved = new Set();
  let total = 0;
  list(value, "threads").forEach((thread, i) => {
    const where = `threads[${i}]`;
    if (!isObject(thread)) throw new InputError(`${where}: expected an object`);
    if (!isNumber(thread.issue)) throw new InputError(`${where}.issue: expected an issue number`);
    if (saved.has(thread.issue)) throw new InputError(`${where}: comments for this issue are already supplied`);
    saved.add(thread.issue);
    list(thread.comments, `${where}.comments`).forEach((comment, j) => {
      const at = `${where}.comments[${j}]`;
      if (!isObject(comment)) throw new InputError(`${at}: expected an object`);
      total += 1;
      if (!linked(comment, project, thread.issue)) return void (comments.unlinked += 1);
      if (!trustedAuthor(comment, trust)) return void (comments.untrusted += 1);
      if (!isUtc(comment.created_at)) throw new InputError(`${at}.created_at: expected an ISO UTC time ending in Z`);
      if (typeof comment.body !== "string" || !trustedText(comment, trust)) {
        withheldAt.push(Date.parse(comment.created_at));
        return void (comments.withheld += 1);
      }
      const first = comment.body.split(/\r?\n/, 1)[0].trim();
      if (!QA_LINE.test(first)) return void (comments.other += 1);
      comments.qa += 1;
      records.push({ project, at: comment.created_at, line: first });
    });
  });
  return { comments: { saved: total, ...comments }, records, withheldAt, saved };
}

/** Pair saved QA comments with ready notices and count QA proof by day. `trust` is { owner, accounts }. */
export function qaExport(input, trust) {
  if (!isObject(input)) throw new InputError("input: expected { cut, project, notices, threads }");
  if (!isUtc(input.cut)) throw new InputError("cut: expected an ISO UTC time ending in Z");
  const project = slug(input.project);
  if (!project) throw new InputError("project: expected owner/name");
  const notices = parseNotices(input.notices);
  const { comments, records, withheldAt, saved } = readThreads(input.threads, project, trust);
  const unavailable = Object.fromEntries(NOTICE_REASONS.map((r) => [r, 0]));
  const available = [];
  for (const n of notices) {
    if (!saved.has(n.issue)) unavailable.unsaved += 1;
    else if (withheldAt.some((ms) => ms <= Date.parse(n.at))) unavailable.withheld += 1;
    else available.push({ project, ...n });
  }
  const days = qaDays({ cut: input.cut, notices: available, records });
  const count = NOTICE_REASONS.reduce((sum, r) => sum + unavailable[r], 0);
  return { comments, notices: { supplied: notices.length, unavailable: { count, ...unavailable } }, ...days };
}

/** Plain-text report: counts only. */
export function format(result) {
  const c = result.comments;
  const n = result.notices;
  const head = [
    `saved comments: ${c.saved}; ${c.qa} QA results, ${c.other} other, ${c.untrusted} untrusted, ${c.unlinked} unlinked, ` +
      `${c.withheld} withheld (unverified text, counted as unknown)`,
    `notices: ${n.supplied}, ${n.supplied - n.unavailable.count} available; ${n.unavailable.count} unavailable ` +
      `(${n.unavailable.unsaved} with no saved comments, ${n.unavailable.withheld} after a withheld comment)`,
    "  (unavailable notices are kept out of every count below)",
  ];
  return `${head.join("\n")}\n${formatDays(result)}`;
}

// qa-days.mjs and qa-coverage.mjs don't export their InputError classes, so theirs are recognised by class name.
const isInputError = (error) => error?.constructor?.name === "InputError" || error instanceof SyntaxError || error?.code === "ENOENT";

function main(argv) {
  const json = argv[0] === "--json";
  const args = json ? argv.slice(1) : argv;
  if (args.length !== 1 || args[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = qaExport(JSON.parse(readFileSync(args[0], "utf8")), checkoutTrust());
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`qa-export: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
