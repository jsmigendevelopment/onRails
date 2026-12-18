#!/usr/bin/env node
// merge-ready (#2348): merging never waits on an agent remembering to. Safe to run every few minutes from any loop.
//   node merge-ready.mjs --repo <owner>/<name> [--cap <n>] [--merge-only]
// First, before any GitHub call, it merges nothing and exits 3 when the loop is stopped (stop-switch.mjs: Loop off,
// hands-on, the stop marker) or the /afk hard stop has passed (merge-ready-state.mjs).
// For each open, non-draft pull request into the default branch, at its current head <sha>, it reads only trusted
// comments (trust.mjs's list and the repo owner; an outside comment's text is never read):
// - Any `Code review: request changes @ <sha>` first line blocks, even when an approval follows. It prints
//   `fix #<pr> round <r> of <cap>` while fewer than --cap shas (default 2, the review cap) were rejected, else
//   `escalate #<pr>`: the coordinator starts that fix round or escalates. It never sits. It queues each once: it posts
//   `Queued: <that line> @ <sha>`, and while a trusted one names the head it prints `wait #<pr>: ... already queued`.
//   --merge-only (the end of a review job, which starts no builder) skips this: only the coordinator's sweep queues.
// - A PR labelled `status:blocked` (blocked.mjs, #2429) holds while its trusted `Blocked @ <sha>:` line names the head:
//   no queue, no merge. Once the head moves, the sweep removes the label and the PR goes back to review.
// - Else it merges when all three hold (the rulings on #2348, 2026-12-16 and 12-17): an unedited comment whose first line is exactly
//   `Code review: approve @ <sha>` and which names `Reviewer run: <run id> · <model>` on a line of its own; that run is
//   none of the builder runs (`Builder-run: <id>` trailers in the pull request's commits, `Builder run: <id>` lines in
//   trusted comments on the issue it closes), and at least one builder run is named; an unedited comment whose first
//   line is exactly `Checks: pass @ <sha>`, and no `Checks: fail @ <sha>` first line. The merge is a REST merge commit
//   pinned to <sha> (`gh pr merge --merge --match-head-commit <sha>` without GraphQL), so a head that moved after the
//   read makes GitHub refuse it, and the new head needs fresh evidence on a later run.
// Last it prints how many approved pull requests are still unmerged and the hours since the last merge into the
// default branch. Some waiting and more than an hour since a merge is the red alarm. It saves that summary for
// `npx onrails doctor` and adds a board FYI when it changes (merge-ready-state.mjs).
// Exit 0: done. 1: the red alarm. 2: a usage error (nothing ran) or a read that failed (that pull request skipped).
// 3: stopped, nothing read or merged.
import { execFileSync } from "node:child_process";
import { trustFromRepo, trustedAuthor } from "../../ask/scripts/github-records.mjs";
import { BLOCKED_LABEL, blockState, blockedHead } from "./blocked.mjs";
import { commandFor } from "./command-for.mjs";
import { hardStop, saveStatus } from "./merge-ready-state.mjs";
import { STOPPED, check as checkStop } from "./stop-switch.mjs";

const USAGE = "usage: merge-ready.mjs --repo <owner>/<name> [--cap <n>] [--merge-only]";
// Neither part may start with "-", so no value reaches gh as an option.
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._][A-Za-z0-9._-]*$/;
const SHA = /^[0-9a-f]{40}$/;
const RUN = "[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}";
const GH_TIMEOUT_MS = 2 * 60 * 1000;
const ALARM_HOURS = 1;

function parse(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--merge-only" && !opts.mergeOnly) opts.mergeOnly = true;
    else if (!["--repo", "--cap"].includes(argv[i]) || argv[i] in opts || i + 1 >= argv.length) return null;
    else opts[argv[i]] = argv[++i];
  }
  const cap = opts["--cap"] ?? "2";
  if (!REPO.test(opts["--repo"] ?? "") || !/^[1-9]$/.test(cap)) return null;
  return { repo: opts["--repo"], cap: Number(cap), mergeOnly: opts.mergeOnly === true };
}

/** `gh api` by gh's full path on PATH, never one in the checkout. Its output; throws with gh's own last line. */
function ghText(...args) {
  const how = commandFor("gh", ["api", ...args]);
  if (how.why) throw new Error(how.why);
  try {
    return execFileSync(how.file, how.args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: how.env,
      windowsVerbatimArguments: how.verbatim, timeout: GH_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    throw new Error(String(error.stderr || error.message).trim().split("\n").at(-1));
  }
}
const gh = (...args) => JSON.parse(ghText(...args));
// Every page's items, one compact JSON per line. Not --slurp: an older gh (2.46 in Codex Cloud) refuses it.
const all = (path) => ghText("--paginate", "--jq", ".[]", path).split("\n").filter((l) => l.trim()).flatMap((l) => JSON.parse(l));

const firstLine = (body) => String(body ?? "").split(/\r?\n/)[0];
const unedited = (c) => typeof c.created_at === "string" && c.updated_at === c.created_at;

/** What the trusted comments say about head `sha`: rejected shas, blocks, the passing checks and approving runs. */
function evidence(comments, trust, sha) {
  const out = { rejected: new Set(), changes: false, queued: false, checksPass: false, checksFail: false, approvals: [] };
  for (const c of comments) {
    if (!trustedAuthor(c, trust)) continue;
    const first = firstLine(c.body);
    const rejected = first.match(/^Code review: request changes @ ([0-9a-f]{40})\s*$/);
    if (rejected) out.rejected.add(rejected[1]);
    if (rejected?.[1] === sha) out.changes = true;
    if (/^Queued: (?:fix|escalate) #\d+\b.* @ ([0-9a-f]{40})\s*$/.exec(first)?.[1] === sha) out.queued = true;
    if (first.startsWith(`Checks: fail @ ${sha}`)) out.checksFail = true;
    if (!unedited(c)) continue;
    if (first === `Checks: pass @ ${sha}`) out.checksPass = true;
    if (first !== `Code review: approve @ ${sha}`) continue;
    const run = String(c.body).match(new RegExp(`^Reviewer run: (${RUN}) · (\\S[^\\r\\n]*)$`, "m"));
    out.approvals.push({ id: c.id, run: run?.[1] });
  }
  return out;
}

/** Every builder run named for `pr`: its commits' trailers and trusted lines on the issue its body closes. */
function builderRuns(repo, pr, trust) {
  const runs = new Set();
  const trailer = new RegExp(`^Builder-run: (${RUN})\\s*$`, "gm");
  for (const c of all(`repos/${repo}/pulls/${pr.number}/commits?per_page=100`)) {
    for (const m of String(c.commit?.message ?? "").matchAll(trailer)) runs.add(m[1]);
  }
  const issue = String(pr.body ?? "").match(/\bCloses #([1-9]\d{0,9})\b/)?.[1];
  if (!issue) return runs;
  const line = new RegExp(`^Builder run: (${RUN})\\s*$`, "gm");
  for (const c of all(`repos/${repo}/issues/${issue}/comments?per_page=100`)) {
    if (!trustedAuthor(c, trust)) continue;
    for (const m of String(c.body ?? "").matchAll(line)) runs.add(m[1]);
  }
  return runs;
}

/** Why the approved head can't merge yet, or null. */
function holdReason(found, builders) {
  if (!found.approvals.some((a) => a.run)) return "the approval names no `Reviewer run: <id> · <model>`";
  if (!builders.size) return "no builder run is named, so the approval can't be shown independent";
  if (!found.approvals.some((a) => a.run && !builders.has(a.run))) return "the only approval comes from a builder run (self-approval)";
  if (found.checksFail) return "a trusted `Checks: fail` names this head";
  if (!found.checksPass) return "no trusted, unedited `Checks: pass` names this head";
  return null;
}

/** A rejected head: queues its fix round or escalation once (a `Queued:` comment), then only says it waits. */
function queue(opts, pr, sha, found, say) {
  const rounds = found.rejected.size;
  const directive = rounds < opts.cap ? `fix #${pr.number} round ${rounds + 1} of ${opts.cap}` : `escalate #${pr.number}`;
  if (found.queued) return say(`wait #${pr.number}: ${directive} already queued @ ${sha}`);
  const why = rounds < opts.cap ? `request changes @ ${sha}` : `${rounds} rejected rounds reached the cap of ${opts.cap}`;
  try {
    ghText("--method", "POST", "-f", `body=Queued: ${directive} @ ${sha}\n\n— merge-ready.mjs (#2348)`, `repos/${opts.repo}/issues/${pr.number}/comments`);
  } catch (error) {
    return say(`couldn't record the queue on #${pr.number} (${error.message}). The next sweep will retry.`);
  }
  say(`${directive}: ${why}`);
}

/** A PR with the terminal label (#2429): true while it holds at its blocked head; at a new head it drops the label. */
function held(opts, pr, sha, comments, trust, say) {
  const at = blockedHead(comments, (c) => trustedAuthor(c, trust));
  const state = blockState(pr, at, sha);
  if (state === "hold") {
    const why = at ? "until its head changes" : "with no trusted Blocked record, left for a person";
    return say(`hold #${pr.number} @ ${sha}: ${BLOCKED_LABEL} ${why}`), true;
  }
  if (state === "release") {
    ghText("--method", "DELETE", `repos/${opts.repo}/issues/${pr.number}/labels/${encodeURIComponent(BLOCKED_LABEL)}`);
    say(`release #${pr.number} @ ${sha}: the head moved from ${at}, so it goes back to review`);
  }
  return false;
}

/** One pull request: prints its line. Returns "merged", "approved" (still unmerged) or null. */
function sweepOne(opts, trust, pr, say) {
  const sha = pr.head?.sha;
  if (!SHA.test(sha ?? "")) return say(`skip #${pr.number}: GitHub gave no head sha`), null;
  const comments = all(`repos/${opts.repo}/issues/${pr.number}/comments?per_page=100`);
  if (held(opts, pr, sha, comments, trust, say)) return null;
  const found = evidence(comments, trust, sha);
  if (found.changes) {
    if (!opts.mergeOnly) queue(opts, pr, sha, found, say);
    return null;
  }
  if (!found.approvals.length) return null;
  const why = holdReason(found, builderRuns(opts.repo, pr, trust));
  if (why) return say(`hold #${pr.number} @ ${sha}: ${why}`), "approved";
  try {
    const merged = gh("--method", "PUT", "-f", "merge_method=merge", "-f", `sha=${sha}`, `repos/${opts.repo}/pulls/${pr.number}/merge`);
    if (merged?.merged !== true) throw new Error(merged?.message ?? "GitHub didn't say it merged");
    say(`merged #${pr.number} @ ${sha} as ${merged.sha}`);
    return "merged";
  } catch (error) {
    say(`not merged #${pr.number} @ ${sha}: ${error.message}`);
    return "approved";
  }
}

/** Hours since the newest merge into `base`, or null when none is listed. */
function hoursSinceMerge(repo, base, now) {
  const closed = gh(`repos/${repo}/pulls?state=closed&base=${encodeURIComponent(base)}&sort=updated&direction=desc&per_page=50`);
  const times = closed.map((p) => Date.parse(p.merged_at ?? "")).filter(Number.isFinite);
  return times.length ? (now - Math.max(...times)) / 3600000 : null;
}

/** Why nothing may merge or start now (the stop switch or a passed /afk hard stop), else null. */
function stopReason(now) {
  const stop = checkStop();
  return stop.stopped ? stop.reason : hardStop(now);
}

/** Every open pull request into the default branch: merges, queues or holds each. Returns the tally. */
function sweepAll(opts, repository, open, say) {
  const trust = trustFromRepo(repository);
  const tally = { merged: 0, approved: [], errors: [] };
  for (const pr of open) {
    if (pr.draft || pr.base?.ref !== repository.default_branch) continue;
    try {
      const result = sweepOne(opts, trust, pr, say);
      if (result === "merged") tally.merged += 1;
      if (result === "approved") tally.approved.push(`#${pr.number}`);
    } catch (error) {
      tally.errors.push(`#${pr.number}: ${error.message}`);
      say(`skip #${pr.number}: a read failed: ${error.message}`);
    }
  }
  return tally;
}

function main(opts) {
  const say = (line) => process.stdout.write(`merge-ready: ${line}\n`);
  const now = Date.parse(process.env.ONRAILS_NOW ?? "") || Date.now();
  const at = new Date(now).toISOString();
  const stopped = stopReason(now); // Before any GitHub call: a stopped loop or a passed hard stop merges nothing.
  if (stopped) return say(`stopped: ${stopped}. Merge nothing, start nothing.`), STOPPED;
  let repository;
  let open;
  try {
    repository = gh(`repos/${opts.repo}`);
    open = all(`repos/${opts.repo}/pulls?state=open&per_page=100`);
  } catch (error) {
    const line = `couldn't read ${opts.repo} or its open pull requests: ${error.message}`;
    say(line);
    saveStatus({ repo: opts.repo, at, merged: 0, approved: [], hours: null, alarm: false, error: error.message, line }, say);
    return 2;
  }
  const tally = sweepAll(opts, repository, open, say);
  let hours = tally.merged ? 0 : null;
  if (hours === null) {
    try {
      hours = hoursSinceMerge(opts.repo, repository.default_branch, now);
    } catch (error) {
      tally.errors.push(`the last merge: ${error.message}`);
      say(`couldn't read the last merge: ${error.message}`);
    }
  }
  const since = hours === null ? "no merge listed" : `last merge ${hours.toFixed(1)} h ago`;
  const line = `${tally.merged} merged, ${tally.approved.length} approved but unmerged${tally.approved.length ? ` (${tally.approved.join(", ")})` : ""}, ${since}`;
  say(line);
  const alarm = tally.approved.length > 0 && (hours === null || hours > ALARM_HOURS);
  saveStatus({ repo: opts.repo, at, merged: tally.merged, approved: tally.approved, hours, alarm, error: tally.errors.join("; ") || null, line }, say);
  if (alarm) {
    say(`🔴 alarm: approved pull requests wait and nothing merged in over ${ALARM_HOURS} h`);
    return 1;
  }
  return tally.errors.length ? 2 : 0;
}

const opts = parse(process.argv.slice(2));
if (!opts) {
  process.stderr.write(`merge-ready: ${USAGE}\n`);
  process.exit(2);
}
process.exitCode = main(opts);
