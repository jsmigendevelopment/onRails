#!/usr/bin/env node
// Plain dispatcher (#2331): picks the work a sweep starts, with no PM model call. It reads one snapshot on stdin:
//   node dispatcher.mjs < snapshot.json
// { "now": "<UTC>", "slots": <n>, "trusted": ["<login>"], "issues": [<every open issue: number, body, labels, author>],
//   "inFlight": [{ "issue": <n>, "kind": "build|review|fix" }], "pullRequests": [{ "number": <n>, "issue": <n>,
//   "state": "awaiting-review|changes-requested|awaiting-merge" }] }
// and prints one plan: merges first, then waiting reviews, then fixes for rejected pull requests, then new builds.
// A build is claimed only when its issue is ready and authorised, in the normal or tiny lane, for one app, carries
// acceptance IDs and names Modules disjoint from all work in flight. Any other ready issue is an exception for the PM.
// While a pull request awaits review or merge, builds never take the last free slot. The same snapshot always gives
// the same plan. The caller applies it (claim labels, branches, agents): this script makes no GitHub call.
// Exit 0: the plan is on stdout. 2: the snapshot is unreadable. 3: the loop is stopped (stop-switch.mjs): start nothing.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { clashes, modulesOf } from "./overlap.mjs";
import { check } from "./stop-switch.mjs";

// Labels that put an issue in someone's hands already, or on hold: it is not authorised for an automatic start.
const HELD = ["needs-human", "on-hold", "agent-working", "status:in-progress"];
const SAFE_LANES = ["lane:normal", "lane:tiny"];
const PRIORITY = /^priority:p([0-3])$/;
const DEPENDS = /^\s*(?:[-*]\s+)?(?:\*\*)?depends on(?:\*\*)?\s*:\s*(?:\*\*)?(.*)$/im;
const STATES = new Set(["awaiting-review", "changes-requested", "awaiting-merge"]);

const names = (issue) => (issue.labels ?? []).map((label) => (typeof label === "string" ? label : label?.name));
const byNumber = (a, b) => a - b;

/** The issue numbers an issue's "Depends on" line names: only a confirmed finish-before-start edge, never "Related". */
export function dependsOn(body) {
  const line = DEPENDS.exec(String(body ?? ""));
  return line ? [...line[1].matchAll(/#(\d+)/g)].map((m) => Number(m[1])) : [];
}

/** The reason a ready issue can't start on its own, or null when the dispatcher may claim it. */
export function exception(issue, trusted) {
  const labels = names(issue);
  const login = issue.author?.login ?? issue.user?.login;
  if (!trusted.includes(login)) return `its author ${login ?? "(unknown)"} is not a trusted account`;
  const held = HELD.find((name) => labels.includes(name));
  if (held) return `it is labelled ${held}`;
  if (labels.includes("lane:risky")) return "it is in the risky lane";
  if (!SAFE_LANES.some((name) => labels.includes(name))) return "it has no lane:normal or lane:tiny label";
  if (labels.includes("cross-app") || labels.filter((name) => name?.startsWith("app:")).length > 1) {
    return "it spans more than one app";
  }
  if (!new RegExp(`\\bAC-${issue.number}-\\d+\\b`).test(String(issue.body ?? ""))) return "it carries no acceptance IDs";
  if (!modulesOf(issue.body)) return "it has no Modules line, so its fence is unknown";
  return null;
}

/** For each issue, the longest chain of open issues that wait on it, itself included. */
function chains(issues) {
  const waiters = new Map(issues.map((issue) => [issue.number, []]));
  for (const issue of issues) {
    for (const n of dependsOn(issue.body)) waiters.get(n)?.push(issue.number);
  }
  const memo = new Map();
  const length = (n, seen) => {
    if (memo.has(n)) return memo.get(n);
    if (seen.has(n)) return 0; // A cycle adds nothing; the issues in it still wait on each other.
    seen.add(n);
    const value = 1 + Math.max(0, ...waiters.get(n).map((w) => length(w, seen)));
    seen.delete(n);
    memo.set(n, value);
    return value;
  };
  return new Map(issues.map((issue) => [issue.number, length(issue.number, new Set())]));
}

const priority = (issue) => Number(names(issue).map((name) => PRIORITY.exec(name ?? "")?.[1]).find(Boolean) ?? 4);

function validate(snapshot) {
  const ok = snapshot && typeof snapshot === "object" && Number.isInteger(snapshot.slots) && snapshot.slots >= 0 &&
    Array.isArray(snapshot.trusted) && Array.isArray(snapshot.issues) &&
    snapshot.issues.every((issue) => Number.isInteger(issue?.number)) &&
    (snapshot.inFlight ?? []).every((work) => Number.isInteger(work?.issue)) &&
    (snapshot.pullRequests ?? []).every((pr) => Number.isInteger(pr?.number) && Number.isInteger(pr?.issue) && STATES.has(pr.state));
  if (!ok) throw new Error("Expected a snapshot with slots, trusted, issues, inFlight and pullRequests.");
}

/** The sweep's plan for one snapshot: merges, reviews, fixes and builds to start, exceptions and waiting reasons. */
export function dispatch(snapshot) {
  validate(snapshot);
  const at = snapshot.now ?? null;
  const issues = [...snapshot.issues].sort((a, b) => a.number - b.number);
  const open = new Map(issues.map((issue) => [issue.number, issue]));
  const inFlight = [...(snapshot.inFlight ?? [])].sort((a, b) => a.issue - b.issue);
  const prs = [...(snapshot.pullRequests ?? [])].sort((a, b) => a.number - b.number);
  const busy = new Set(inFlight.map((work) => work.issue));
  let free = Math.max(0, snapshot.slots - inFlight.length);

  const merges = prs.filter((pr) => pr.state === "awaiting-merge").map((pr) => pr.number);
  // Reviews and fixes take free slots before any build, in pull request order; one already in flight isn't started again.
  const take = (state) => {
    const started = prs.filter((pr) => pr.state === state && !busy.has(pr.issue)).slice(0, free).map((pr) => pr.number);
    free -= started.length;
    return started;
  };
  const reviews = take("awaiting-review");
  const fixes = take("changes-requested");
  const reviewPending = prs.some((pr) => pr.state !== "changes-requested");
  let builds = Math.max(0, free - (reviewPending ? 1 : 0));

  // Every issue with work in flight or a pull request holds its fence, read from its own Modules line.
  const fence = (n) => ({ n, modules: modulesOf(open.get(n)?.body) });
  const holders = [...new Set([...inFlight.map((work) => work.issue), ...prs.map((pr) => pr.issue)])].sort(byNumber).map(fence);
  const length = chains(issues);
  const ready = issues.filter((issue) => names(issue).includes("status:ready") && !holders.some((h) => h.n === issue.number))
    .sort((a, b) => priority(a) - priority(b) || length.get(b.number) - length.get(a.number) || a.number - b.number);

  const claim = [];
  const exceptions = [];
  const waiting = [];
  for (const issue of ready) {
    const why = exception(issue, snapshot.trusted);
    if (why) {
      exceptions.push({ issue: issue.number, reason: why, at });
      continue;
    }
    const blockers = dependsOn(issue.body).filter((n) => open.has(n)).sort(byNumber);
    const found = clashes(fence(issue.number), holders);
    let reason = null;
    if (blockers.length) reason = `it depends on open ${blockers.map((n) => `#${n}`).join(", ")}`;
    else if (found.length) reason = found.join(" ");
    else if (builds === 0) reason = reviewPending && free > 0 ? "the last free slot is kept for review or fix work" : "no free slot";
    if (reason) {
      waiting.push({ issue: issue.number, reason, at });
      continue;
    }
    claim.push(issue.number);
    holders.push(fence(issue.number));
    builds--;
    free--;
  }
  return { at, merges, reviews, fixes, claim, exceptions, waiting, freeSlots: free };
}

function main() {
  const stop = check();
  if (stop.stopped) {
    process.stderr.write(`The loop is stopped: ${stop.reason}. Start nothing.\n`);
    return 3;
  }
  let snapshot;
  try {
    snapshot = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    // A JSON parser error can quote issue text.
    process.stderr.write("Dispatcher: could not read the snapshot on stdin.\n");
    return 2;
  }
  try {
    process.stdout.write(`${JSON.stringify(dispatch(snapshot), null, 2)}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`Dispatcher: ${error.message}\n`);
    return 2;
  }
}

/** True when node started this file, also through a symlink (as in overlap.mjs, #506). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main();
