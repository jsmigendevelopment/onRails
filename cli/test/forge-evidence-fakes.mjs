// Two synthetic forge adapters for forge-evidence.mjs's v1 contract (#3619, slice 1). Each maps its own made-up
// forge's payload shape into v1, the way a real adapter would; neither touches a network or a real forge. A scenario
// is written once, forge-neutral, and each fake turns it into its own payload first, so the tests compare what the two
// adapters produce from the same facts.
import { join } from "node:path";
import { REPO, SCRIPTS } from "./insights-land-fakes.mjs";

export const { normalizeEvidence, forgeDecision, CONTRACT_VERSION } = await import(join(REPO, SCRIPTS, "forge-evidence.mjs"));

export const HEAD = "c".repeat(40);
export const BASE = "b".repeat(40);
export const OLD_HEAD = "a".repeat(40);
export const OLD_BASE = "d".repeat(40);
export const APP = "acme/app";
export const trusted = (login) => login === "maintainer" || login === "second";

/** A forge-neutral scenario: what happened, with no forge's field names. */
export const scenario = (over = {}) => ({
  head: HEAD, base: BASE, mergeable: true,
  reviews: [{ who: "maintainer", what: "approve", at: HEAD }],
  checks: [{ name: "npm run build", ok: "pass", at: HEAD, on: BASE }, { name: "npm run typecheck", ok: "pass", at: HEAD, on: BASE }],
  ...over,
});

// Forge one: pull-request style. Reviews carry an upper-case state and the commit they were given on.
const HUB_STATE = { approve: "APPROVED", "request-changes": "CHANGES_REQUESTED", revoked: "DISMISSED" };
const HUB_CHECK = { pass: "success", fail: "failure", skipped: "skipped" };
export const hubPayload = (s) => ({
  number: 40, head: { sha: s.head }, base: { sha: s.base, repo: { full_name: APP } }, mergeable: s.mergeable,
  reviews: s.reviews.map((r) => ({ user: { login: r.who }, state: HUB_STATE[r.what], commit_id: r.at, author_association: "OWNER" })),
  check_runs: s.checks.map((c) => ({ name: c.name, conclusion: HUB_CHECK[c.ok], head_sha: c.at, base_sha: c.on })),
});
const HUB_VERDICT = { APPROVED: "approve", CHANGES_REQUESTED: "request-changes", DISMISSED: "revoked" };
const HUB_RESULT = { success: "pass", failure: "fail", skipped: "skipped" };
/** The adapter: its forge's author_association is the forge's claim, never trust, so it isn't passed on. */
export function hubAdapter(p, { version = CONTRACT_VERSION } = {}) {
  return {
    version, repository: p.base.repo.full_name, change: p.number, head: p.head.sha, base: p.base.sha, mergeable: p.mergeable,
    reviews: p.reviews.map((r) => ({ reviewer: r.user.login, verdict: HUB_VERDICT[r.state], revision: r.commit_id })),
    evidence: p.check_runs.map((c) => ({ command: c.name, result: HUB_RESULT[c.conclusion], revision: c.head_sha, base: c.base_sha })),
  };
}

// Forge two: merge-request style. Approval is an event stream (approved / unapproved), checks are pipeline jobs.
const LAB_ACTION = { approve: "approved", "request-changes": "requested_changes", revoked: "unapproved" };
const LAB_STATUS = { pass: "passed", fail: "failed", skipped: "skipped" };
export const labPayload = (s) => ({
  project: APP, iid: 40, sha: s.head, diff_refs: { base_sha: s.base }, has_conflicts: s.mergeable === false,
  events: s.reviews.map((r) => ({ author: { username: r.who }, action: LAB_ACTION[r.what], sha: r.at })),
  jobs: s.checks.map((c) => ({ script: c.name, status: LAB_STATUS[c.ok], commit: c.at, target_sha: c.on })),
});
const LAB_VERDICT = { approved: "approve", requested_changes: "request-changes", unapproved: "revoked" };
const LAB_RESULT = { passed: "pass", failed: "fail", skipped: "skipped" };
export function labAdapter(p, { version = CONTRACT_VERSION } = {}) {
  return {
    version, repository: p.project, change: p.iid, head: p.sha, base: p.diff_refs.base_sha, mergeable: !p.has_conflicts,
    reviews: p.events.map((e) => ({ reviewer: e.author.username, verdict: LAB_VERDICT[e.action], revision: e.sha })),
    evidence: p.jobs.map((j) => ({ command: j.script, result: LAB_RESULT[j.status], revision: j.commit, base: j.target_sha })),
  };
}

/** One scenario through both adapters, as [name, v1 input]. */
export const viaBoth = (s, opts) => [["hub", hubAdapter(hubPayload(s), opts)], ["lab", labAdapter(labPayload(s), opts)]];
