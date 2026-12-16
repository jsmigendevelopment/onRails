#!/usr/bin/env node
// The orphan sweep (../../ask/references/handoffs.md) from the lists the sweep already fetched. It makes no API calls.
//   node orphans.mjs --github <issues.json> [--github <prs.json>] [--json]
// The issue list needs `comments,body,createdAt,author` (board.md, "Render"), in gh's camelCase or REST's snake_case.
// Only issues and comments by the repo owner or an approved account count. It finds:
//   - no-receipt: a handoff record (a `Handoff ·` comment, an issue labelled `handoff` or whose body starts
//     with `Handoff ·`, or a `Claimed by` comment) with no receipt that answers it, once past its "check by" time
//     (UTC, Z, GMT or an offset such as +01:00), or 2 hours after it when it names none, or one this can't read.
//     A `Handoff ·` record is answered only by a `Got it ·` that names its ID and current revision, from its
//     recipient, after it and by that time (../../ask/scripts/request-id.mjs, #1423). A `Claimed by` claim is
//     answered by any later `Got it ·` (#1490);
//   - legacy: a `Handoff ·` record with no ID. It is ambiguous, so no receipt answers it;
//   - stale-claim: a `status:in-progress` issue with no open pull request from this repo whose claimed branch has
//     had no commit and no claim for 2 hours. It reads the branch from local git, so run `git fetch origin --prune`;
//   - unknown-branch: a claim 2 hours old whose branch has no local or `origin/` ref, or a name this can't check.
//     Fetch and run again; never retake a claim on it.
// ONRAILS_NOW sets the clock, for tests.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkoutTrust, trustedAuthor, trustedText } from "../../ask/scripts/github-records.mjs";
import { match, parse } from "../../ask/scripts/request-id.mjs";

const HOURS_2 = 2 * 3600e3;
export const HANDOFF = /^Handoff ·/;
const CLAIM = /^Claimed by /;
export const RECEIPT = /^Got it ·/;
const CHECK_BY = /check by (\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?\s*([^\s·]*)/i;
const BRANCH = /· branch `?([^\s`]+)`?/;

const labelsOf = (row) => (row.labels || []).map((l) => (typeof l === "string" ? l : l.name));
const time = (ts) => Date.parse(ts) || 0;
/** When a comment or an issue was made: gh's createdAt, or REST's created_at. */
export const madeAt = (x) => time(x.createdAt ?? x.created_at);
/** "2026-11-27 09:00 UTC" for a time in ms. */
export const utc = (ms) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
/** The issue a `feat/<n>-...` or `fix/<n>-...` branch is for, as the board reads it. */
export const issueFromBranch = (ref) => Number(String(ref || "").match(/^[\w-]+\/(\d+)[-_]/)?.[1]) || undefined;

/** The issue's comments by the repo owner or an approved account. */
export const comments = (row, trust) => (row.comments || []).filter((c) => trustedText(c, trust));
/** One rule for every headline: the comment's first text, after any leading space. */
export const headed = (c, re) => re.test(String(c.body || "").trimStart());

/** The handoff records on one issue: its trusted body when it is one, and each record comment. */
function records(row, trust, replies) {
  // The `handoff` label makes the body the record only when no comment is one: the sender may have commented instead.
  const labelled = labelsOf(row).includes("handoff") && !replies.some((c) => headed(c, HANDOFF));
  const isRecord = trustedText(row, trust) && (labelled || headed(row, HANDOFF));
  const out = isRecord ? [{ at: madeAt(row) || time(row.updatedAt ?? row.updated_at), text: String(row.body || "") }] : [];
  for (const c of replies) if (headed(c, HANDOFF) || headed(c, CLAIM)) out.push({ at: madeAt(c), text: c.body, claim: headed(c, CLAIM) });
  return out;
}

/** The zone after a check-by time as minutes east of UTC, or null when it names none or one this can't read. */
function zoneOffset(token) {
  const t = token.replace(/[.,;:)]+$/, "");
  if (/^(UTC|GMT|Z)$/i.test(t)) return 0;
  const m = t.match(/^(?:UTC|GMT)?([+-])(\d{2}):?(\d{2})$/i);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null;
}

/** The record's "check by" time in ms, or null when it has none that is a real time in a zone this reads. */
function checkBy(text) {
  const m = String(text).match(CHECK_BY);
  const offset = m && zoneOffset(m[6]);
  if (offset === null || offset === undefined) return null;
  const [y, mo, d, h, mi] = m.slice(1, 6).map(Number);
  const at = new Date(Date.UTC(y, mo - 1, d, h, mi));
  // Date.UTC rolls 25:00 or 30 February over to the next day; a real time comes back unchanged.
  const real = at.getUTCFullYear() === y && at.getUTCMonth() === mo - 1 && at.getUTCDate() === d && at.getUTCHours() === h && at.getUTCMinutes() === mi;
  return real ? at.getTime() - offset * 60e3 : null;
}

/** A branch name from comment text that git may read: no leading dash, letters, digits and `_./-`, and git's own check. */
function validBranch(name, cwd) {
  if (!name || name.startsWith("-") || !/^[\p{L}\p{N}_./-]+$/u.test(name)) return false;
  try {
    execFileSync("git", ["check-ref-format", "--branch", name], { cwd, stdio: "ignore" });
    return true;
  } catch {
    return false; // git refuses the name: it can't be a branch
  }
}

/** The branch's last commit time from `origin/` or a local branch, or null when neither ref exists here. */
function lastCommit(branch, cwd) {
  for (const ref of [`refs/remotes/origin/${branch}`, `refs/heads/${branch}`]) {
    try {
      const out = execFileSync("git", ["log", "-1", "--format=%cI", "--end-of-options", ref, "--"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (out) return time(out);
    } catch {
      // No such ref here: try the next one.
    }
  }
  return null;
}

/** The handoff records with an ID that no receipt answers, each at its latest revision, and why replies were refused. */
function unanswered(identified, receipts) {
  const latest = new Map();
  for (const r of identified) latest.set(r.id, Math.max(r.rev, latest.get(r.id) ?? 0));
  return identified.filter((r) => r.rev === latest.get(r.id)).flatMap((record) => {
    const refused = new Set();
    for (const receipt of receipts) {
      // A receipt with no ID is worth naming only when it is this recipient's, after the record.
      const ours = receipt.id ? receipt.id === record.id : receipt.at > record.at && receipt.from === record.to;
      if (!ours) continue;
      const why = match(record, receipt);
      if (why === null) return [];
      refused.add(why);
    }
    return [{ id: record.ref, to: record.to ?? "no recipient named", due: record.due, refused: [...refused] }];
  });
}

/** The issue's overdue handoffs and claims as one orphan, and its records with no ID as another. */
function noReceipt(row, trust, replies, now) {
  const receipts = replies.filter((c) => headed(c, RECEIPT)).map((c) => ({ ...parse(c.body), at: madeAt(c) }));
  const all = records(row, trust, replies).map((r) => ({ ...r, due: checkBy(r.text) ?? r.at + HOURS_2 }));
  const handoffs = all.filter((r) => !r.claim).map((r) => ({ ...r, ...parse(r.text) }));
  const identified = handoffs.filter((r) => r.kind === "handoff");
  const legacy = handoffs.filter((r) => r.kind !== "handoff");
  // Claims keep the time-only rule until they carry IDs (#1490).
  const claims = all.filter((r) => r.claim && !receipts.some((c) => c.at > r.at));
  const silent = unanswered(identified, receipts).filter((r) => now > r.due);
  const due = [...claims, ...silent].map((r) => r.due).filter((d) => now > d);
  const out = [];
  if (due.length) {
    const since = Math.min(...due);
    const who = silent.map((s) => ` · waiting on ${s.to} (${s.id})${s.refused.length ? ` refused: ${s.refused.join(", ")}` : ""}`).join("");
    out.push({ issue: row.number, kind: "no-receipt", since, note: `no \`Got it ·\` receipt · past its check by, ${utc(since)}${who}`, ...(silent.length && { silent: silent.map(({ id, to, refused }) => ({ id, to, refused })) }) });
  }
  if (legacy.length) {
    const to = legacy.map((r) => r.to).filter(Boolean).join(", ");
    const note = `legacy, ambiguous · ${legacy.length} handoff record(s) with no ID${to ? `, to ${to}` : ""} · no receipt can answer`;
    out.push({ issue: row.number, kind: "legacy", since: Math.min(...legacy.map((r) => r.at)), note });
  }
  return out;
}

function claimOrphan(row, replies, review, now, cwd) {
  const claim = replies.filter((c) => headed(c, CLAIM)).at(-1);
  if (!claim || !labelsOf(row).includes("status:in-progress") || review.issues.has(row.number)) return null;
  const branch = claim.body.match(BRANCH)?.[1];
  if (review.branches.has(branch)) return null;
  const claimedAt = madeAt(claim);
  const valid = validBranch(branch, cwd);
  const commit = valid ? lastCommit(branch, cwd) : null;
  if (commit === null) {
    if (now - claimedAt <= HOURS_2) return null; // a fresh claim may not be pushed yet
    const note = valid ? `claim · branch ${branch} not found here · fetch, then run again` : "claim · its branch name isn't one this can check · fix the claim";
    return { issue: row.number, kind: "unknown-branch", since: claimedAt, note };
  }
  const last = Math.max(claimedAt, commit);
  return now - last > HOURS_2 ? { issue: row.number, kind: "stale-claim", since: last, note: `stale claim · branch ${branch} · no commit since ${utc(last)}` } : null;
}

/** Every orphan in the open issues and pull requests: { issue, kind, since, note }, by issue number. */
export function findOrphans({ issues = [], prs = [], now = Date.now(), cwd = process.cwd(), trust = checkoutTrust(cwd) }) {
  // A fork's branch can carry any name, so only this repo's pull requests put a claim in review.
  const own = prs.filter((p) => !p.isCrossRepository && trustedAuthor(p, trust));
  const review = { branches: new Set(own.map((p) => p.headRefName)), issues: new Set(own.map((p) => issueFromBranch(p.headRefName)).filter(Boolean)) };
  const out = [];
  for (const row of issues) {
    const replies = comments(row, trust);
    out.push(...[...noReceipt(row, trust, replies, now), claimOrphan(row, replies, review, now, cwd)].filter(Boolean));
  }
  return out.sort((a, b) => a.issue - b.issue);
}

/** Issues and pull requests from --github files: gh list output, sorted by shape as board.mjs does. */
export function readLists(files) {
  const lists = { issues: [], prs: [] };
  for (const f of files) {
    const data = JSON.parse(readFileSync(f, "utf8"));
    for (const row of Array.isArray(data) ? data : [...(data.issues || []), ...(data.prs || [])]) {
      if (row.headRefName !== undefined) lists.prs.push(row);
      else lists.issues.push(row);
    }
  }
  return lists;
}

function main(argv) {
  const files = argv.flatMap((a, i) => (a === "--github" && argv[i + 1] ? [argv[i + 1]] : []));
  if (!files.length) {
    console.log("Usage: orphans.mjs --github <issues.json> [--github <prs.json>] [--json]");
    return 2;
  }
  const now = process.env.ONRAILS_NOW ? time(process.env.ONRAILS_NOW) : Date.now();
  const found = findOrphans({ ...readLists(files), now });
  if (argv.includes("--json")) console.log(JSON.stringify(found));
  else console.log(found.length ? found.map((o) => `#${o.issue} · ${o.note}`).join("\n") : "No orphans.");
  return 0;
}

/** True when node started this file, also through a symlinked file or folder: import.meta.url is the real path, so
 * argv[1] is resolved to its real path too (#506, as in pr-size.mjs, #439). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
