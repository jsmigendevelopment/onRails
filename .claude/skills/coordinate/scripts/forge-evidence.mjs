// Forge evidence contract v1 (#3619, slice 1): the normalization boundary in front of head-gate.mjs's predicate, so
// equivalent review and check evidence from any forge adapter gives the same merge decision and reason codes.
// An adapter maps its own forge's records into the v1 shape below; normalizeEvidence() validates it and drops what
// doesn't count at the current head and base; forgeDecision() runs headGate() on what's left in the configured gates
// mode. Pure: no forge read or write, no clock, no environment. Trust stays with the caller's repository policy: the
// caller passes `trusted(login)`, and a record that brings its own trust claim is refused.
//
// v1 input:
//   { version: 1, repository: "owner/name", change: <pull request number>, head: <sha>, base: <sha>,
//     mergeable?: true|false|null, changedFiles?: [path],
//     reviews?: [{ reviewer: <login>, verdict: "approve"|"request-changes"|"revoked", revision: <sha>, must?: <n> }],
//     evidence?: [{ command: <command>, result: "pass"|"fail"|"skipped", revision: <sha>, base: <sha> }] }
// `head` and `base` are the forge's current head and base. Reviews are in the order they were given; a reviewer's last
// review at the current head is the one that counts. Any other field, version or shape is refused (fail closed).
import { headGate, isKitRepo } from "./head-gate.mjs";

export const CONTRACT_VERSION = 1;

const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._][A-Za-z0-9._-]*$/;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;
const TOP = new Set(["version", "repository", "change", "head", "base", "mergeable", "changedFiles", "reviews", "evidence"]);
const REVIEW = new Set(["reviewer", "verdict", "revision", "must"]);
const EVIDENCE = new Set(["command", "result", "revision", "base"]);
const VERDICTS = new Set(["approve", "request-changes", "revoked"]);
const RESULTS = new Set(["pass", "fail", "skipped"]);
const AT = "1970-01-01T00:00:00Z";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const extra = (obj, allowed) => Object.keys(obj).filter((k) => !allowed.has(k));
const refuse = (codes, why) => ({ ok: false, codes: [...new Set(codes)].sort(), why });

/** Why one review or evidence item isn't v1, or null. Codes name the class: an own trust claim, a bad revision, a bad shape. */
function itemProblem(item, allowed, label) {
  if (!isObject(item)) return ["shape-malformed", `${label} isn't an object`];
  const unknown = extra(item, allowed);
  // A field the contract doesn't have is refused; one that claims trust or authority is the source vouching for itself.
  if (unknown.some((k) => /trust|author|owner|association|permission|role/i.test(k))) return ["trust-from-source", `${label} carries its own trust claim (${unknown.join(", ")})`];
  if (unknown.length) return ["shape-unknown-field", `${label} has fields the contract doesn't: ${unknown.join(", ")}`];
  for (const key of ["revision", "base"]) {
    if (allowed.has(key) && !SHA.test(item[key] ?? "")) return ["revision-malformed", `${label}'s ${key} isn't a 40-character lower-case sha`];
  }
  return null;
}

function reviewProblem(r, i) {
  const label = `review ${i}`;
  const p = itemProblem(r, REVIEW, label);
  if (p) return p;
  if (typeof r.reviewer !== "string" || !LOGIN.test(r.reviewer)) return ["shape-malformed", `${label}'s reviewer isn't a login`];
  if (!VERDICTS.has(r.verdict)) return ["shape-malformed", `${label}'s verdict isn't approve, request-changes or revoked`];
  if ("must" in r && !(Number.isInteger(r.must) && r.must >= 0)) return ["shape-malformed", `${label}'s must isn't a whole number`];
  return null;
}

function evidenceProblem(e, i) {
  const label = `evidence ${i}`;
  const p = itemProblem(e, EVIDENCE, label);
  if (p) return p;
  if (typeof e.command !== "string" || e.command.trim() === "" || /[\r\n]/.test(e.command)) return ["shape-malformed", `${label}'s command isn't one line`];
  if (!RESULTS.has(e.result)) return ["shape-malformed", `${label}'s result isn't pass, fail or skipped`];
  return null;
}

/** Why the input as a whole isn't v1, or null. */
function inputProblem(input) {
  if (!isObject(input)) return ["shape-malformed", "the evidence isn't an object"];
  // No fallback: a missing, newer, older or string version is refused, never read as v1.
  if (input.version !== CONTRACT_VERSION) return ["version-unsupported", `contract version ${JSON.stringify(input.version)} isn't ${CONTRACT_VERSION}`];
  const unknown = extra(input, TOP);
  if (unknown.length) return ["shape-unknown-field", `the evidence has fields the contract doesn't: ${unknown.join(", ")}`];
  if (typeof input.repository !== "string" || !REPO.test(input.repository)) return ["shape-malformed", "repository isn't a plain owner/name"];
  if (!(Number.isInteger(input.change) && input.change > 0)) return ["shape-malformed", "change isn't a pull request number"];
  if (!SHA.test(input.head ?? "") || !SHA.test(input.base ?? "")) return ["revision-malformed", "head or base isn't a 40-character lower-case sha"];
  if (!(input.mergeable === undefined || input.mergeable === null || typeof input.mergeable === "boolean")) return ["shape-malformed", "mergeable isn't true, false or null"];
  if (input.changedFiles !== undefined && !(Array.isArray(input.changedFiles) && input.changedFiles.every((f) => typeof f === "string" && f !== ""))) return ["shape-malformed", "changedFiles isn't a list of paths"];
  for (const key of ["reviews", "evidence"]) {
    if (input[key] !== undefined && !Array.isArray(input[key])) return ["shape-malformed", `${key} isn't a list`];
  }
  return null;
}

/**
 * Validate v1 evidence and keep only what counts at the current head and base. `trusted(login)` is the caller's
 * repository policy. Returns { ok: false, codes, why } for input it refuses outright, else { ok: true, evidence, codes }
 * where `codes` names each record it set aside (stale head, changed tested base, revoked or untrusted review).
 */
export function normalizeEvidence(input, { trusted } = {}) {
  if (typeof trusted !== "function") return refuse(["trust-missing"], "no trust policy was given, so no reviewer can count");
  const whole = inputProblem(input);
  if (whole) return refuse([whole[0]], whole[1]);
  const reviews = input.reviews ?? [];
  const evidence = input.evidence ?? [];
  const problems = [...reviews.map(reviewProblem), ...evidence.map(evidenceProblem)].filter(Boolean);
  if (problems.length) return refuse(problems.map((p) => p[0]), problems.map((p) => p[1]).join("; "));

  const codes = new Set();
  const last = new Map();
  for (const r of reviews) {
    if (r.revision !== input.head) { codes.add("review-stale-head"); continue; }
    if (trusted(r.reviewer) !== true) { codes.add("review-untrusted"); continue; }
    last.set(r.reviewer, r);
  }
  const kept = [];
  for (const [reviewer, r] of last) {
    if (r.verdict === "revoked") { codes.add("review-revoked"); continue; }
    kept.push({ reviewer, verdict: r.verdict, must: r.must ?? 0 });
  }
  const current = [];
  for (const e of evidence) {
    if (e.revision !== input.head) codes.add("evidence-stale-head");
    else if (e.base !== input.base) codes.add("evidence-base-changed");
    else current.push({ command: e.command, result: e.result });
  }
  return {
    ok: true,
    codes: [...codes].sort(),
    evidence: {
      version: CONTRACT_VERSION, repository: input.repository, change: input.change, head: input.head, base: input.base,
      mergeable: input.mergeable ?? null, changedFiles: input.changedFiles ?? null,
      reviews: kept.sort((a, b) => (a.reviewer < b.reviewer ? -1 : a.reviewer > b.reviewer ? 1 : 0)), evidence: current,
    },
  };
}

const recordLine = (record) => `<!-- onrails-insights ${JSON.stringify(record).replaceAll("--", "-\\u002d")} -->`;

/** The normalized evidence as the trusted, unedited comments headGate() reads. Check results only in gate mode. */
function asComments(n, { checks }) {
  const comment = (id, login, body) => ({ id, user: { login, type: "User" }, created_at: AT, updated_at: AT, body });
  const out = n.reviews.map((r, i) => {
    const header = r.verdict === "approve" ? `Code review: approve @ ${n.head}` : `Code review: request changes @ ${n.head}`;
    const record = { v: 1, kind: "review", pr: n.change, sha: n.head, verdict: r.verdict === "approve" ? "pass" : "changes", must: r.must };
    return comment(i + 1, r.reviewer, `${header}\n\n${recordLine(record)}`);
  });
  if (checks && n.evidence.length) {
    const pass = n.evidence.every((e) => e.result === "pass");
    const record = { v: 1, kind: "check", pr: n.change, sha: n.head, state: pass ? "success" : "failure",
      commands: n.evidence.map((e) => ({ name: e.command, result: e.result, seconds: 0 })), failed_step: null, flaky_rerun: false };
    out.push(comment(out.length + 1, "forge-evidence", `Checks: ${pass ? "pass" : "fail"} @ ${n.head}\n\n${recordLine(record)}`));
  }
  return out;
}

// The predicate's own reasons, as stable codes. Order matters: the first match wins.
const REASON_CODES = [
  [/merge conflict/, "merge-conflict"],
  [/requests changes|must-fix/, "review-changes"],
  [/no trusted, unedited `Code review: approve/, "review-missing"],
  [/no trusted, unedited `Checks: pass/, "evidence-missing"],
  [/Checks: fail|check record for/, "evidence-failed"],
];
const codeOf = (reason) => REASON_CODES.find(([re]) => re.test(reason))?.[1] ?? "predicate-other";

/**
 * The merge decision for v1 evidence: { merge, codes, reasons }. `mode` is the configured gates mode (gates-mode.mjs);
 * anything but "audit" is "gate", the stricter one. In audit mode no check result is read, so evidence can't add a
 * gate. The same evidence from any adapter gives the same answer: the predicate sees only the normalized record.
 */
export function forgeDecision(input, { trusted, mode = "gate" } = {}) {
  const n = normalizeEvidence(input, { trusted });
  if (!n.ok) return { merge: false, codes: n.codes, reasons: [`refused: ${n.why}`] };
  const checks = mode !== "audit";
  const e = n.evidence;
  const reasons = headGate({
    pr: e.change, sha: e.head, head: e.head, comments: asComments(e, { checks }), trusted: () => true,
    changedFiles: e.changedFiles ?? undefined, kit: isKitRepo(e.repository), checks, mergeable: e.mergeable ?? undefined,
  });
  const codes = new Set(n.codes);
  for (const r of reasons) codes.add(codeOf(r));
  return { merge: reasons.length === 0, codes: [...codes].sort(), reasons };
}
