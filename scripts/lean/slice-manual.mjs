#!/usr/bin/env node
// #3098 slice 2: whether each demonstrated slice of a sliced issue had a manual run. Each slice is its own PR, so a
// slice's report is classified on its own: one slice's filled test table never credits a sibling, and never credits
// the parent issue, which counts as documented only when every one of its slices documented a run. The reading of a
// report is manual-coverage.mjs's own (classifyReport, unchanged): a run is a table row with all four cells filled in;
// a bare claim ("the page loaded") is no run, never a pass or a fail.
//   node scripts/lean/slice-manual.mjs [--json] <slices.json>
// Input: { "slices": [ { "issue": 12, "slice": 1, "report": "..." | null } ] }
// A slice whose report the record doesn't hold counts "unrecorded", never "no run". No slice with a recorded report
// (empty input included) is "unmeasured", never full coverage. Output holds counts only: no issue numbers, slice
// names or report text. Exit 0: report printed. Exit 2: bad arguments or input.
// Example (run from the repo root):
//   printf '%s' '{"slices":[{"issue":1,"slice":1,"report":"| Input | Expected | Actual | Result |\n|---|---|---|---|\n| a | b | b | pass |"},{"issue":1,"slice":2,"report":"Checked by hand: the page loaded."}]}' > /tmp/slices.json
//   node scripts/lean/slice-manual.mjs /tmp/slices.json
//   # slice manual runs: 1 of 2 recorded slices documented a run (pass 1, fail 0, unknown 0), 1 no documented run, 0 unrecorded
//   #   parent issues: 0 of 1 fully documented, 1 partial, 0 with no documented run
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { classifyReport } from "./manual-coverage.mjs";

const USAGE = "usage: slice-manual.mjs [--json] <slices.json>";
class InputError extends Error {}

const label = (v) => (typeof v === "string" && v.trim()) || (Number.isInteger(v) && v > 0);

function check(slice, i, seen) {
  const where = `slices[${i}]`;
  if (!slice || typeof slice !== "object" || Array.isArray(slice)) throw new InputError(`${where}: expected an object`);
  if (!Number.isInteger(slice.issue) || slice.issue < 1) throw new InputError(`${where}.issue: expected an issue number`);
  if (!label(slice.slice)) throw new InputError(`${where}.slice: expected a slice number or name`);
  if (!(slice.report === null || slice.report === undefined || typeof slice.report === "string")) {
    throw new InputError(`${where}.report: expected report text or null`);
  }
  const key = `${slice.issue}\u0000${slice.slice}`;
  if (seen.has(key)) throw new InputError(`${where}.slice: duplicate slice of one issue`);
  seen.add(key);
}

/** Per-slice manual-run coverage, as counts only. */
export function countSliceManual(input) {
  if (!input || !Array.isArray(input.slices)) throw new InputError("slices: expected an array");
  const seen = new Set();
  const perIssue = new Map(); // issue -> { slices, runs }
  const out = { issues: 0, slices: 0, recorded: 0, unrecorded: 0, runs: 0, noRun: 0, pass: 0, fail: 0, unknown: 0, parents: { documented: 0, partial: 0, none: 0 } };
  input.slices.forEach((slice, i) => {
    check(slice, i, seen);
    const p = perIssue.get(slice.issue) ?? { slices: 0, runs: 0 };
    perIssue.set(slice.issue, p);
    p.slices += 1;
    out.slices += 1;
    if (typeof slice.report !== "string") return void (out.unrecorded += 1);
    out.recorded += 1;
    const r = classifyReport(slice.report);
    if (!r.run) return void (out.noRun += 1);
    out.runs += 1;
    out[r.result] += 1;
    p.runs += 1;
  });
  out.issues = perIssue.size;
  // A parent issue is documented only when every slice ran; one slice's table makes it partial, never documented.
  for (const p of perIssue.values()) {
    if (p.runs === 0) out.parents.none += 1;
    else if (p.runs === p.slices) out.parents.documented += 1;
    else out.parents.partial += 1;
  }
  out.status = out.recorded ? "measured" : "unmeasured";
  return out;
}

/** Plain-text report: counts only. */
export function format(r) {
  const head = r.status === "unmeasured"
    ? `slice manual runs: unmeasured (no slice report recorded; ${r.unrecorded} unrecorded)`
    : `slice manual runs: ${r.runs} of ${r.recorded} recorded slices documented a run (pass ${r.pass}, fail ${r.fail}, unknown ${r.unknown}), ${r.noRun} no documented run, ${r.unrecorded} unrecorded`;
  const p = r.parents;
  return [
    head,
    `  parent issues: ${p.documented} of ${r.issues} fully documented, ${p.partial} partial, ${p.none} with no documented run`,
    "  (a slice's table never credits a sibling or its parent; unrecorded: report not in the record)",
  ].join("\n") + "\n";
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = countSliceManual(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || ["ENOENT", "EISDIR", "EACCES"].includes(error?.code))) throw error;
    // The reason names a field path or the kind of failure, never the input's values or a path.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code ? `input file could not be read (${error.code})` : error.message;
    process.stderr.write(`slice-manual: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
