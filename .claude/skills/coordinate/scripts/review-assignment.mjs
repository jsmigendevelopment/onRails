#!/usr/bin/env node
// A review assignment stays open until a durable verdict exists (#2401). The loop closes it only on a trusted,
// unedited `Code review: approve @ <sha>` or `Code review: request changes @ <sha>` comment whose sha is both the head
// the reviewer was given and the pull request's current head. A failed run, a run that ended without a verdict and a
// moved head all leave it open, with the reason, so the next sweep assigns the review again.
//   node review-assignment.mjs <pr> --repo <owner>/<name> --sha <assigned head> [--run running|failed|finished]
// Exit 0: closed, the verdict is printed. 1: open (or something couldn't be read), each reason listed. 2: a usage error.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { repoTrust, trustedAuthor } from "../../ask/scripts/github-records.mjs";
import { commandFor } from "./command-for.mjs";

const USAGE = "usage: review-assignment.mjs <pr> --repo <owner>/<name> --sha <40-character sha> [--run running|failed|finished]";
const NUMBER = /^[1-9]\d{0,9}$/;
const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._][A-Za-z0-9._-]*$/;
const RUNS = new Set(["running", "failed", "finished"]);
const GH_TIMEOUT_MS = 2 * 60 * 1000;
const VERDICT = /^Code review: (approve|request changes) @ ([0-9a-f]{40})\s*$/;

const firstLine = (body) => String(body ?? "").split(/\r?\n/)[0];
// An edited comment could have had its verdict line changed after the fact, so it never closes an assignment.
const unedited = (c) => typeof c.created_at === "string" && c.updated_at === c.created_at;

/**
 * The state of one review assignment. `assigned` is the head sha the reviewer was given, `head` the pull request's
 * current head, `run` the reviewer run's state, `comments` its issue comments and `trusted(c)` whether a comment's
 * author is trusted. Returns { open, verdict, why }: `open` is false only with a verified verdict for the matching head.
 */
export function reviewAssignment({ assigned, head, run = "finished", comments, trusted }) {
  if (!SHA.test(head ?? "")) return { open: true, verdict: null, why: ["the pull request's head couldn't be read"] };
  if (assigned !== head) {
    return { open: true, verdict: null, why: [`the head moved from ${assigned} to ${head}: assign a review of the new head`] };
  }
  const found = comments.filter(trusted).filter(unedited)
    .map((c) => VERDICT.exec(firstLine(c.body))).find((m) => m && m[2] === head);
  if (found) return { open: false, verdict: found[1], why: [] };
  const why = [`no trusted, unedited \`Code review: <verdict> @ ${head}\` comment`];
  if (run === "failed") why.push("the reviewer run failed: assign the review again");
  else if (run === "running") why.push("the reviewer run is still going");
  else why.push("the reviewer run ended without a verdict: assign the review again");
  return { open: true, verdict: null, why };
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
    if (!["--repo", "--sha", "--run"].includes(rest[i]) || rest[i] in opts || i + 1 >= rest.length) return null;
    opts[rest[i]] = rest[i + 1];
  }
  const run = opts["--run"] ?? "finished";
  if (!NUMBER.test(pr ?? "") || !REPO.test(opts["--repo"] ?? "") || !SHA.test(opts["--sha"] ?? "") || !RUNS.has(run)) return null;
  return { pr, repo: opts["--repo"], assigned: opts["--sha"], run };
}

export function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    process.stderr.write(`review-assignment: ${USAGE}\n`);
    return 2;
  }
  let state;
  try {
    const trust = repoTrust(opts.repo, gh);
    const head = JSON.parse(gh(`repos/${opts.repo}/pulls/${opts.pr}`))?.head?.sha;
    const comments = JSON.parse(gh("--paginate", "--slurp", `repos/${opts.repo}/issues/${opts.pr}/comments?per_page=100`)).flat();
    state = reviewAssignment({ ...opts, head, comments, trusted: (c) => trustedAuthor(c, trust) });
  } catch (error) {
    process.stdout.write(`review-assignment: couldn't read #${opts.pr} or its comments, so its review stays open: ${error.message}\n`);
    return 1;
  }
  const lines = state.open
    ? [`review-assignment: #${opts.pr}'s review stays open:`, ...state.why.map((w) => `- ${w}`)]
    : [`review-assignment: #${opts.pr} @ ${opts.assigned}: closed, verdict ${state.verdict}.`];
  process.stdout.write(`${lines.join("\n")}\n`);
  return state.open ? 1 : 0;
}

/** True when node started this file, also through a symlink (as head-gate.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
