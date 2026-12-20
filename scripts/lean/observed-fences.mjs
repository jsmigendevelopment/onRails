#!/usr/bin/env node
// #3092 slice 4 (M1): rule 6 ("stay inside the fence") for sliced issues, measured against the right fence. A slice PR
// is checked against the path list of the slice it declares, never against the union of every slice's paths, so a
// slice 2 PR that edits a slice 1 file is out of scope. The check itself is module-scope.mjs's scopeOf, read-only.
// It reads only the one file it is given: no network, no logs, no other files. Counts only; it decides nothing.
//   node scripts/lean/observed-fences.mjs [--json] <input.json>
// Input: { "issue": { "trusted": true, "slices": { "1": ["scripts/a.mjs"], "2": ["scripts/b.mjs"] } },
//          "changes": [ { "pr": 41, "slice": 2, "files": ["scripts/a.mjs"] } ] }
// Instead of "slices", the issue may carry its saved "body": each "### Slice <n>" section's "Fence — only `a`, `b`."
// sentence gives that slice's paths. "trusted" must be true: only an issue a trusted account wrote declares a fence.
// Missing evidence never passes. A change is unavailable when the issue is missing or not marked trusted, when the
// change has no slice identifier, when its slice declares no path list, or when it has no file list. Unavailable
// changes stay out of the measured denominator. Paths follow module-scope.mjs (whole segments, its shared hot spots).
// Output holds counts and change positions only: no paths, PR titles or logins. Exit 0: report printed. Exit 2: bad input.
// Example (run from the repo root; prints "changes 1, unavailable 1, measured 0, in 0, out 0 (0 files)" and the reason):
//   echo '{"issue":{"trusted":true,"slices":{"1":["a.mjs"]}},"changes":[{"pr":1,"files":["a.mjs"]}]}' > /tmp/fences.json
//   node scripts/lean/observed-fences.mjs /tmp/fences.json
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { scopeOf } from "./module-scope.mjs";

const USAGE = "usage: observed-fences.mjs [--json] <input.json>";
const REASONS = ["noIssue", "untrustedIssue", "noSlice", "noSliceFence", "noFiles"];
const REASON_TEXT = { noIssue: "no issue", untrustedIssue: "issue not marked trusted", noSlice: "no slice identifier", noSliceFence: "slice declares no path list", noFiles: "no file list" };

class InputError extends Error {}

const isSliceId = (v) => Number.isInteger(v) && v > 0;
const isPaths = (v) => Array.isArray(v) && v.every((p) => typeof p === "string");

/** Each "### Slice <n>" section's fence paths: the backticked names in its "Fence — only ..." sentence. */
export function slicesOf(body) {
  const slices = {};
  const parts = String(body).split(/^###\s+Slice\s+(\d+)\b.*$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const line = parts[i + 1].split(/\r?\n/).find((l) => /^\s*Fence\b/i.test(l));
    if (!line) continue;
    const end = line.indexOf("`.");
    const sentence = end === -1 ? line : line.slice(0, end + 1);
    const paths = [...sentence.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim()).filter(Boolean);
    if (paths.length) slices[parts[i]] = paths;
  }
  return slices;
}

/** The issue's slice fences as { "<n>": [paths] }, or a reason every change is unavailable. */
function readIssue(issue) {
  if (issue === undefined || issue === null) return { reason: "noIssue" };
  if (typeof issue !== "object" || Array.isArray(issue)) throw new InputError("input.issue: expected an object");
  if (issue.trusted !== true) return { reason: "untrustedIssue" };
  if (issue.slices !== undefined) {
    if (!issue.slices || typeof issue.slices !== "object" || Array.isArray(issue.slices)) throw new InputError("input.issue.slices: expected an object");
    for (const [id, paths] of Object.entries(issue.slices)) {
      if (!/^[1-9]\d*$/.test(id)) throw new InputError("input.issue.slices: keys must be slice numbers");
      if (paths !== null && !isPaths(paths)) throw new InputError(`input.issue.slices.${id}: expected a list of paths or null`);
    }
    return { slices: issue.slices };
  }
  if (typeof issue.body === "string") return { slices: slicesOf(issue.body) };
  return { slices: {} };
}

/** One change's status: "in", "out" or an unavailable reason, with its count of outside files. */
function statusOf(change, issue, where) {
  if (!change || typeof change !== "object" || Array.isArray(change)) throw new InputError(`${where}: expected an object`);
  const { slice, files } = change;
  if (slice !== undefined && slice !== null && !isSliceId(slice)) throw new InputError(`${where}.slice: expected a slice number`);
  if (files !== undefined && files !== null && !isPaths(files)) throw new InputError(`${where}.files: expected a list of paths`);
  if (issue.reason) return { status: issue.reason, outside: 0 };
  if (!isSliceId(slice)) return { status: "noSlice", outside: 0 };
  const fence = issue.slices[String(slice)];
  if (!Array.isArray(fence) || !fence.some((p) => p.trim())) return { status: "noSliceFence", outside: 0 };
  if (!files) return { status: "noFiles", outside: 0 };
  // Only the selected slice's paths: the union of every slice would hide a change made in a sibling slice's files.
  const r = scopeOf({ modules: fence, files }, where);
  return { status: r.verdict, outside: r.outside.length };
}

/** The report for a parsed input object. Throws InputError on bad input. */
export function observeFences(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.changes)) throw new InputError('input: expected { "issue": {}, "changes": [] }');
  const issue = readIssue(input.issue);
  const counts = { changes: input.changes.length, unavailable: 0, measured: 0, in: 0, out: 0, outsideFiles: 0 };
  const changes = { in: [], out: [], unavailable: [] };
  const unavailable = Object.fromEntries(REASONS.map((r) => [r, 0]));
  input.changes.forEach((change, i) => {
    const { status, outside } = statusOf(change, issue, `input.changes[${i}]`);
    if (status === "in" || status === "out") {
      counts[status] += 1;
      counts.outsideFiles += outside;
      changes[status].push(i);
    } else {
      counts.unavailable += 1;
      unavailable[status] += 1;
      changes.unavailable.push(i);
    }
  });
  counts.measured = counts.in + counts.out;
  return { counts, unavailable, changes };
}

/** Plain-text report: counts and change positions only. */
export function format(result) {
  const c = result.counts;
  const lines = [`changes ${c.changes}, unavailable ${c.unavailable}, measured ${c.measured}, in ${c.in}, out ${c.out} (${c.outsideFiles} files)`];
  if (c.out) lines.push(`outside their slice's fence: changes[${result.changes.out.join(", ")}]`);
  if (c.unavailable) {
    const why = REASONS.filter((r) => result.unavailable[r]).map((r) => `${REASON_TEXT[r]} ${result.unavailable[r]}`).join(", ");
    lines.push(`unavailable (missing evidence): changes[${result.changes.unavailable.join(", ")}]; ${why}`);
  }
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
    const result = observeFences(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`observed-fences: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
