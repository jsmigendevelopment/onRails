#!/usr/bin/env node
// The terminal label for a capped pull request (#2429). The worker and the sweep agree on one label, so a PR at its cap
// is never queued again at the same head (a loop once re-queued one capped PR 8 times in 5 hours).
//   node blocked.mjs --repo <owner>/<name> --pr <n> --head <sha> --reason "<why, one line>"
// The worker runs it in the same step as it refuses a capped PR (`health.mjs fix-gate` says `blocker`). It adds the
// `status:blocked` label and posts one comment whose first line is `Blocked @ <sha>: <reason>`. A trusted comment for that
// head already there is never posted again. A head that moved since the worker read it blocks nothing.
// merge-ready.mjs (the sweep) reads the same label and line: at the blocked head it queues nothing; once the head moves,
// it removes the label and the PR goes back to review once. Only a new head clears it.
// Exit 0: blocked (or it already was). 1: the head moved, nothing done. 2: a usage error or a GitHub call failed.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { trustFromRepo, trustedAuthor } from "../../ask/scripts/github-records.mjs";
import { commandFor } from "./command-for.mjs";

export const BLOCKED_LABEL = "status:blocked";
const LINE = /^Blocked @ ([0-9a-f]{40}):/;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._][A-Za-z0-9._-]*$/;
const SHA = /^[0-9a-f]{40}$/;
const USAGE = 'usage: blocked.mjs --repo <owner>/<name> --pr <n> --head <sha> --reason "<why>"';
const GH_TIMEOUT_MS = 2 * 60 * 1000;

/** The label names on a pull request or issue record. */
export const labelNames = (record) => (record?.labels ?? []).map((label) => (typeof label === "string" ? label : label?.name));

/** The head the newest trusted `Blocked @ <sha>:` comment names, or null when none does. */
export function blockedHead(comments, isTrusted) {
  let head = null;
  for (const c of comments) {
    const sha = LINE.exec(String(c.body ?? "").split(/\r?\n/)[0])?.[1];
    if (sha && isTrusted(c)) head = sha;
  }
  return head;
}

/** What a sweep does with a PR's terminal label: null (not blocked), "hold" (same head or no record) or "release". */
export function blockState(record, recordedHead, head) {
  if (!labelNames(record).includes(BLOCKED_LABEL)) return null;
  // No trusted record means a person added the label: there is no head to compare, so it stays for them.
  return recordedHead === null || recordedHead === head ? "hold" : "release";
}

function parse(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!["--repo", "--pr", "--head", "--reason"].includes(argv[i]) || argv[i] in opts || i + 1 >= argv.length) return null;
    opts[argv[i].slice(2)] = argv[i + 1];
  }
  const reason = String(opts.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!REPO.test(opts.repo ?? "") || !/^[1-9]\d{0,9}$/.test(opts.pr ?? "") || !SHA.test(opts.head ?? "") || !reason) return null;
  return { repo: opts.repo, pr: Number(opts.pr), head: opts.head, reason };
}

/** `gh api` by gh's full path on PATH, never one in the checkout. Its parsed output; throws with gh's own last line. */
function gh(...args) {
  const how = commandFor("gh", ["api", ...args]);
  if (how.why) throw new Error(how.why);
  try {
    return JSON.parse(execFileSync(how.file, how.args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: how.env,
      windowsVerbatimArguments: how.verbatim, timeout: GH_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 }) || "null");
  } catch (error) {
    throw new Error(String(error.stderr || error.message).trim().split("\n").at(-1));
  }
}

/** Adds the label and the one reason comment at `opts.head`. Returns the exit code. */
export function block(opts, say) {
  const trust = trustFromRepo(gh(`repos/${opts.repo}`));
  const head = gh(`repos/${opts.repo}/pulls/${opts.pr}`)?.head?.sha;
  if (head !== opts.head) return say(`not blocked #${opts.pr}: its head is now ${head ?? "unknown"}, not ${opts.head}`), 1;
  gh("--method", "POST", "-f", `labels[]=${BLOCKED_LABEL}`, `repos/${opts.repo}/issues/${opts.pr}/labels`);
  const comments = gh(`repos/${opts.repo}/issues/${opts.pr}/comments?per_page=100`) ?? [];
  if (blockedHead(comments, (c) => trustedAuthor(c, trust)) === opts.head) {
    return say(`blocked #${opts.pr} @ ${opts.head}: already recorded`), 0;
  }
  const body = `Blocked @ ${opts.head}: ${opts.reason}\n\nThe loop queues no fix or review for this pull request until its head changes.\n\n— blocked.mjs (#2429)`;
  gh("--method", "POST", "-f", `body=${body}`, `repos/${opts.repo}/issues/${opts.pr}/comments`);
  say(`blocked #${opts.pr} @ ${opts.head}: ${opts.reason}`);
  return 0;
}

function main(argv) {
  const say = (line) => process.stdout.write(`blocked: ${line}\n`);
  const opts = parse(argv);
  if (!opts) return process.stderr.write(`blocked: ${USAGE}\n`), 2;
  try {
    return block(opts, say);
  } catch (error) {
    process.stderr.write(`blocked: #${opts.pr} not blocked: ${error.message}\n`);
    return 2;
  }
}

/** True when node started this file, also through a symlink (as in dispatcher.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
