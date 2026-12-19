#!/usr/bin/env node
// #3092 slice 3 (M1): how many recorded review requests got a timely, independent verdict at the exact head they asked
// about. It reads only the one file it is given: no network, no logs, no other files. It reports coverage and decides
// nothing: no merge eligibility, label or policy follows from it, and approve and request changes count alike.
//   node scripts/lean/observed-reviews.mjs [--json] <input.json>
// Input: { "requests": [ { "project": "acme/app", "pr": 12, "sha": "<40-hex>", "requestedAt": "<ISO UTC>",
//                          "builder": "<login>", "reviewer": "<login>" } ],
//          "verdicts": [ { "project": "acme/app", "pr": 12, "author": "<login>", "createdAt": "<ISO UTC>",
//                          "updatedAt": "<ISO UTC>", "body": "Code review: approve @ <40-hex>\n..." } ] }
// A verdict answers a request when its project, PR and full revision match. Revision and the verdict format come from
// review-assignment.mjs's reviewAssignment, read-only: the first line is `Code review: approve @ <sha>` or `Code review:
// request changes @ <sha>`, and an edited comment (updatedAt != createdAt) never counts. It must come from the supplied
// reviewer, who is not the supplied builder (independent), inside the half-open day [requestedAt, requestedAt + 24h)
// from release-days.mjs's releaseWindows. Each request is then covered, stale (a qualifying verdict only at another
// head), untimely (the right verdict only outside that day), not independent (reviewer is the builder) or none.
// Missing evidence never passes: a request missing any field above is unavailable, and without a "verdicts" list
// every request is unavailable. Unavailable requests stay out of the measured denominator.
// Output holds counts and request positions only: no logins, shas or bodies. Exit 0: report printed. Exit 2: bad input.
// Example (run from the repo root; prints "requests 1, unavailable 1, measured 0, covered 0 of 0"):
//   echo '{"requests":[{"project":"acme/app","pr":1}]}' > /tmp/reviews.json
//   node scripts/lean/observed-reviews.mjs /tmp/reviews.json
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { reviewAssignment } from "../../.agents/skills/coordinate/scripts/review-assignment.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: observed-reviews.mjs [--json] <input.json>";
const SHA = /^[0-9a-f]{40}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const REQUEST_FIELDS = ["project", "pr", "sha", "requestedAt", "builder", "reviewer"];
const STATUSES = ["covered", "stale", "untimely", "notIndependent", "none"];

class InputError extends Error {}

const isLogin = (v) => typeof v === "string" && v.trim() !== "";
const isProject = (v) => typeof v === "string" && /^[^/\s]+\/[^/\s]+$/.test(v);
const isPr = (v) => Number.isInteger(v) && v > 0;
const isUtc = (v) => typeof v === "string" && UTC.test(v) && !Number.isNaN(Date.parse(v));
const sameLogin = (a, b) => a.toLowerCase() === b.toLowerCase();

const CHECKS = { project: isProject, pr: isPr, sha: (v) => typeof v === "string" && SHA.test(v), requestedAt: isUtc, builder: isLogin, reviewer: isLogin };

/** One request checked: { ...fields } when complete, { missing } when evidence is absent. Throws on a wrong type. */
function readRequest(request, where) {
  if (!request || typeof request !== "object" || Array.isArray(request)) throw new InputError(`${where}: expected an object`);
  const missing = REQUEST_FIELDS.filter((f) => request[f] === undefined || request[f] === null || request[f] === "");
  for (const f of REQUEST_FIELDS) {
    if (!missing.includes(f) && !CHECKS[f](request[f])) throw new InputError(`${where}.${f}: unexpected value`);
  }
  return missing.length ? { missing } : Object.fromEntries(REQUEST_FIELDS.map((f) => [f, request[f]]));
}

/** One verdict record checked. Every field is required: a verdict without its time or author proves nothing. */
function readVerdict(verdict, where) {
  if (!verdict || typeof verdict !== "object" || Array.isArray(verdict)) throw new InputError(`${where}: expected an object`);
  if (!isProject(verdict.project)) throw new InputError(`${where}.project: expected owner/name`);
  if (!isPr(verdict.pr)) throw new InputError(`${where}.pr: expected a PR number`);
  if (!isLogin(verdict.author)) throw new InputError(`${where}.author: expected a login`);
  if (!isUtc(verdict.createdAt)) throw new InputError(`${where}.createdAt: expected an ISO UTC time ending in Z`);
  if (!isUtc(verdict.updatedAt)) throw new InputError(`${where}.updatedAt: expected an ISO UTC time ending in Z`);
  if (typeof verdict.body !== "string") throw new InputError(`${where}.body: expected a string`);
  // reviewAssignment reads GitHub's comment field names.
  return { project: verdict.project, pr: verdict.pr, author: verdict.author, at: Date.parse(verdict.createdAt),
    comment: { body: verdict.body, created_at: verdict.createdAt, updated_at: verdict.updatedAt } };
}

/** True when reviewAssignment closes a review of `sha` on these comments from this reviewer. */
function verdictAt(sha, verdicts, reviewer) {
  return !reviewAssignment({ assigned: sha, head: sha, comments: verdicts.map((v) => v.comment), trusted: (c) => verdicts.some((v) => v.comment === c && sameLogin(v.author, reviewer)) }).open;
}

/** Every full sha the reviewer recorded an unedited verdict at, by reviewAssignment's own reading. */
function verdictShas(verdicts, reviewer) {
  const shas = new Set();
  for (const v of verdicts) {
    const sha = v.comment.body.split(/\r?\n/, 1)[0].match(/@ ([0-9a-f]{40})\s*$/)?.[1];
    if (sha && verdictAt(sha, [v], reviewer)) shas.add(sha);
  }
  return shas;
}

/** The status of one complete request against the supplied verdicts. */
function statusOf(request, verdicts) {
  if (sameLogin(request.builder, request.reviewer)) return "notIndependent";
  const { start, end } = releaseWindows({ release: request.requestedAt, repositories: [] }).windows.after;
  const [from, to] = [Date.parse(start), Date.parse(end)];
  const onPr = verdicts.filter((v) => v.project.toLowerCase() === request.project.toLowerCase() && v.pr === request.pr);
  const timely = onPr.filter((v) => v.at >= from && v.at < to);
  if (verdictAt(request.sha, timely, request.reviewer)) return "covered";
  if (verdictAt(request.sha, onPr, request.reviewer)) return "untimely";
  const other = [...verdictShas(timely, request.reviewer)].filter((sha) => sha !== request.sha);
  return other.length ? "stale" : "none";
}

/** The coverage report for a parsed input object. Throws InputError on bad input. */
export function observeReviews(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.requests)) throw new InputError('input: expected { "requests": [], "verdicts": [] }');
  if (input.verdicts !== undefined && !Array.isArray(input.verdicts)) throw new InputError("input.verdicts: expected a list");
  const requests = input.requests.map((r, i) => readRequest(r, `input.requests[${i}]`));
  const verdicts = input.verdicts === undefined ? null : input.verdicts.map((v, i) => readVerdict(v, `input.verdicts[${i}]`));
  const counts = { requests: requests.length, unavailable: 0, measured: 0, ...Object.fromEntries(STATUSES.map((s) => [s, 0])) };
  const byStatus = Object.fromEntries([...STATUSES, "unavailable"].map((s) => [s, []]));
  requests.forEach((request, i) => {
    const status = verdicts === null || request.missing ? "unavailable" : statusOf(request, verdicts);
    counts[status] += 1;
    byStatus[status].push(i);
  });
  counts.measured = counts.requests - counts.unavailable;
  return { counts, requests: byStatus, verdictsSupplied: verdicts !== null };
}

/** Plain-text report: counts and request positions only. */
export function format(result) {
  const c = result.counts;
  const lines = [`requests ${c.requests}, unavailable ${c.unavailable}, measured ${c.measured}, covered ${c.covered} of ${c.measured}`];
  if (c.measured) lines.push(`stale ${c.stale}, untimely ${c.untimely}, not independent ${c.notIndependent}, none ${c.none}`);
  if (!result.verdictsSupplied) lines.push("no verdicts supplied: every request is unavailable");
  else if (c.unavailable) lines.push(`unavailable (missing evidence): requests[${result.requests.unavailable.join(", ")}]`);
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = observeReviews(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`observed-reviews: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
