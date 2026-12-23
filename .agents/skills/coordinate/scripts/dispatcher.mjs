#!/usr/bin/env node
// Plain dispatcher (#2331): picks the work a sweep starts, with no PM model call. It reads one snapshot on stdin:
//   node dispatcher.mjs < snapshot.json
// { "now": "<UTC>", "slots": <n>, "trusted": ["<login>"], "issues": [<every open issue: number, body, labels, author>],
//   "inFlight": [{ "issue": <n>, "kind": "build|review|fix|proof" }], "pullRequests": [{ "number": <n>, "issue": <n>,
//   "state": "awaiting-review|changes-requested|awaiting-merge" }], "verifiedDecisionSources": ["<docs/path>"] }
// Optional approvedPlan: issue numbers in the approved scope. Rebuild approved from eligible work every sweep.
// A fix-now bypasses the list alone. Proof-only issues go to proofs, never to a builder.
// In-flight and PR records can carry `branch`, `files` (changed paths, including rename sources), and `capped`
// (true when the file list is incomplete). A PR record can carry `blocked: true` (labelled status:blocked at its head,
// #2429): it starts no review or fix, and still holds its fence. `verifiedDecisionSources` lists decision paths
// verified as files on main.
// The plan lists merges first, then waiting reviews, then fixes for rejected pull requests, then new builds.
// An automatic claim needs an authorised single-app issue in the normal or tiny lane with acceptance checks,
// resolved decisions and a known fence. Dependencies and overlaps keep eligible issues waiting.
// While a pull request awaits review or merge, builds never take the last free slot. The same snapshot always gives
// the same plan. The caller applies it (claim labels, branches, agents): this script makes no GitHub call.
// Exit 0: the plan is on stdout. 2: the snapshot is unreadable. 3: the loop is stopped (stop-switch.mjs): start nothing.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { plainIssueBody, readAcs } from "../../issues/scripts/check-gate-acs.mjs";
import { decisionProblems } from "../../issues/scripts/check-issue-readiness.mjs";
import { clashes, modulesOf } from "./overlap.mjs";
import { check } from "./stop-switch.mjs";

// Labels that put an issue in someone's hands already, on hold, blocked or deferred: it is not authorised for an
// automatic start, even with status:ready (#2443). Removing the label makes it eligible again.
const HELD = ["needs-human", "on-hold", "agent-working", "status:in-progress", "status:blocked"];
const SAFE_LANES = ["lane:normal", "lane:tiny"];
const PRIORITY = /^priority:p([0-3])$/;
const DEPENDS = /^[ \t]*(?:[-*+][ \t]+)?(?:\*\*)?(?:depends on|blocks start)(?:\*\*)?[ \t]*:[ \t]*(?:\*\*)?(.*)$/gim;
const STATES = new Set(["awaiting-review", "changes-requested", "awaiting-merge"]);

const names = (issue) => (issue.labels ?? []).map((label) => (typeof label === "string" ? label : label?.name));
const byNumber = (a, b) => a - b;
const fixNow = (issue) => names(issue).includes("fix-now");
const PROOF = /^[ \t]*(?:[-*+][ \t]+)?(?:\*\*)?kind(?:\*\*)?[ \t]*:(?:\*\*)?[ \t]*proof-only[ \t]*$/im;

// Only an explicit, trusted declaration removes an edge. Test descriptions and quoted examples carry no authority.
function startGraph(issues, trusted) {
  const proofs = new Set();
  for (const issue of issues) {
    if (!trusted.includes(issue.author?.login ?? issue.user?.login)) continue;
    if (names(issue).includes("proof-only") || PROOF.test(plainIssueBody(issue.body ?? "", { readiness: true }))) {
      proofs.add(issue.number);
    }
  }
  const removedProofEdges = [];
  const inputs = new Map();
  for (const { number, body } of issues) {
    const code = [];
    for (const dep of dependsOn(body)) {
      if (proofs.has(dep)) removedProofEdges.push({ issue: number, proof: dep });
      else code.push(dep);
    }
    inputs.set(number, code);
  }
  return { inputs, proofs, removedProofEdges };
}

/** The issue numbers in confirmed finish-before-start fields. */
export function dependsOn(body) {
  const fields = plainIssueBody(String(body ?? ""), { readiness: true }).matchAll(DEPENDS);
  const numbers = [...fields].flatMap(([, text]) => [...text.matchAll(/#(\d+)/g)].map((m) => Number(m[1])));
  return [...new Set(numbers)];
}

/** The reason a ready issue can't start on its own, or null when the dispatcher may claim it. */
export function exception(issue, trusted, verifiedDecisionSources = new Set(), proofOnly = false) {
  const labels = names(issue);
  const login = issue.author?.login ?? issue.user?.login;
  if (!trusted.includes(login)) return `its author ${login ?? "(unknown)"} is not a trusted account`;
  const held = HELD.find((name) => labels.includes(name)) ?? labels.find((name) => name?.startsWith("deferred:"));
  if (held) return `it is labelled ${held}`;
  if (labels.includes("lane:risky")) return "it is in the risky lane";
  if (!SAFE_LANES.some((name) => labels.includes(name))) return "it has no lane:normal or lane:tiny label";
  if (labels.includes("cross-app") || labels.filter((name) => name?.startsWith("app:")).length > 1) {
    return "it spans more than one app";
  }
  const issueAc = new RegExp(`^AC-${issue.number}-\\d+$`);
  if (!readAcs(issue.body, { readiness: true }).some(({ id }) => issueAc.test(id))) return "it carries no acceptance IDs";
  if (!proofOnly && !modulesOf(issue.body)) return "it has no Modules line, so its fence is unknown";
  return decisionProblems(issue.body, (path) => verifiedDecisionSources.has(path))[0] ?? null;
}

/** For each issue, the longest chain of open issues that wait on it, itself included. */
function chains(issues, inputs) {
  const waiters = new Map(issues.map((issue) => [issue.number, []]));
  for (const issue of issues) {
    for (const n of inputs.get(issue.number)) waiters.get(n)?.push(issue.number);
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

function heldFences(records, fence) {
  const holders = new Map();
  for (const { issue, branch, files, capped } of records) {
    const holder = holders.get(issue) ?? { ...fence(issue), branches: new Set(), files: [], capped: false };
    if (branch) holder.branches.add(branch);
    for (const file of files ?? []) holder.files.push(file);
    holder.capped ||= capped === true;
    holders.set(issue, holder);
  }
  return [...holders.values()].sort((a, b) => a.n - b.n).map(({ branches, ...holder }) => ({
    ...holder, branch: [...branches].join(", ") || "(unknown)",
  }));
}

const strings = (value) => Array.isArray(value) && value.every((entry) => typeof entry === "string");
const validWork = (work) => Number.isInteger(work?.issue) && (work.branch === undefined || typeof work.branch === "string") &&
  (work.files === undefined || strings(work.files)) && (work.capped === undefined || typeof work.capped === "boolean");

function validate(snapshot) {
  const ok = snapshot && typeof snapshot === "object" && Number.isInteger(snapshot.slots) && snapshot.slots >= 0 &&
    Array.isArray(snapshot.trusted) && Array.isArray(snapshot.issues) &&
    snapshot.issues.every((issue) => Number.isInteger(issue?.number)) &&
    (snapshot.approvedPlan === undefined || (Array.isArray(snapshot.approvedPlan) && snapshot.approvedPlan.every(Number.isSafeInteger))) &&
    strings(snapshot.verifiedDecisionSources ?? []) &&
    (snapshot.inFlight ?? []).every(validWork) &&
    (snapshot.pullRequests ?? []).every((pr) => validWork(pr) && Number.isInteger(pr.number) && STATES.has(pr.state) &&
      (pr.blocked === undefined || typeof pr.blocked === "boolean"));
  if (!ok) throw new Error("Expected a snapshot with slots, trusted, issues, inFlight and pullRequests.");
}

/** The sweep's plan for one snapshot: merges, reviews, fixes and builds to start, exceptions and waiting reasons. */
export function dispatch(snapshot) {
  validate(snapshot);
  const at = snapshot.now ?? null;
  const issues = [...snapshot.issues].sort((a, b) => a.number - b.number);
  const open = new Map(issues.map((issue) => [issue.number, issue]));
  const { inputs, proofs: proofIds, removedProofEdges } = startGraph(issues, snapshot.trusted);
  // Keep a running observation off the builder count and file fences, but never dispatch it twice.
  const runningProofs = new Set();
  const inFlight = [];
  for (const work of snapshot.inFlight ?? []) {
    if (work.kind === "proof" && proofIds.has(work.issue)) runningProofs.add(work.issue);
    else inFlight.push(work);
  }
  inFlight.sort((a, b) => a.issue - b.issue);
  const allPrs = [...(snapshot.pullRequests ?? [])].sort((a, b) => a.number - b.number);
  // A blocked PR (#2429) waits for a new head: no review, fix or merge starts on it, and it keeps no slot.
  const blocked = allPrs.filter((pr) => pr.blocked === true).map((pr) => pr.number);
  const prs = allPrs.filter((pr) => pr.blocked !== true);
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

  // A holder can change files outside its declared Modules. Combine evidence from its active work and PRs.
  const fence = (n) => ({ n, modules: modulesOf(open.get(n)?.body) });
  const holders = heldFences([...inFlight, ...allPrs], fence);
  const verifiedDecisionSources = new Set(snapshot.verifiedDecisionSources ?? []);
  const length = chains(issues, inputs);
  const scope = snapshot.approvedPlan === undefined ? null : new Set(snapshot.approvedPlan);
  const ready = issues.filter((issue) => !runningProofs.has(issue.number) && !holders.some((h) => h.n === issue.number) &&
    (fixNow(issue) || (names(issue).includes("status:ready") && (!scope || scope.has(issue.number)))))
    .sort((a, b) => Number(fixNow(b)) - Number(fixNow(a)) || priority(a) - priority(b) || length.get(b.number) - length.get(a.number) || a.number - b.number);

  const approved = [];
  const proofs = [];
  let warning = null;
  const claim = [];
  const exceptions = [];
  const waiting = [];
  for (const issue of ready) {
    const why = exception(issue, snapshot.trusted, verifiedDecisionSources, proofIds.has(issue.number));
    if (why) {
      exceptions.push({ issue: issue.number, reason: why, at });
      continue;
    }
    const blockers = inputs.get(issue.number).filter((n) => open.has(n)).sort(byNumber);
    if (!blockers.length && proofIds.has(issue.number)) {
      proofs.push(issue.number);
      continue;
    }
    const found = clashes(fence(issue.number), holders);
    let reason = null;
    if (blockers.length) reason = `it depends on open ${blockers.map((n) => `#${n}`).join(", ")}`;
    else if (found.length) reason = found.join(" ");
    else {
      // The queue includes candidates beyond this sweep's free slots. Never wait for a planning handoff to refill it.
      if (!fixNow(issue)) approved.push(issue.number);
      if (free > 0) warning ??= `Builder idle with ready work at sweep time: #${issue.number}`;
      if (builds === 0) reason = reviewPending && free > 0 ? "the last free slot is kept for review or fix work" : "no free slot";
    }
    if (reason) {
      waiting.push({ issue: issue.number, reason, at });
      continue;
    }
    claim.push(issue.number);
    holders.push(fence(issue.number));
    builds--;
    free--;
  }
  return { at, merges, reviews, fixes, blocked, claim, exceptions, waiting, freeSlots: free, approved, proofs, removedProofEdges, warning };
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
