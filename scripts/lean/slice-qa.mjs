#!/usr/bin/env node
// #3098 slice 1: ready notices matched to each slice's own revision. Each slice of a sliced issue is its own PR with its
// own head, so a slice's "ready to try" notice is credited only by QA that passed at that slice's head: a sibling's pass
// never credits it. The matching is qa-coverage.mjs's own (checkQa, unchanged), run on each slice's notice; this only
// groups the results per slice.
//   node scripts/lean/slice-qa.mjs [--json] <slices.json>
// Input: { "slices": [ { "issue": 12, "slice": 1, "sha": "<full 40-char sha>" } ],
//          "records": [ "QA: pass @ <full sha>", "QA: fail @ <full sha>" ] }   (qa-result.mjs's first line, as posted)
// No slices is "unmeasured", never full coverage. Output holds counts only: no issue numbers, slice names, shas or
// records. Exit 0: report printed. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkQa } from "./qa-coverage.mjs";

const USAGE = "usage: slice-qa.mjs [--json] <slices.json>";
// qa-coverage.mjs's gap reasons, as count keys.
const REASONS = { "no QA record at this revision": "noRecord", "QA failed at this revision": "failed", "QA flaky at this revision": "flaky" };
class InputError extends Error {}

const label = (v) => (typeof v === "string" && v.trim()) || (Number.isInteger(v) && v > 0);

function check(slice, i, seen) {
  const where = `slices[${i}]`;
  if (!slice || typeof slice !== "object") throw new InputError(`${where}: expected an object`);
  if (!Number.isInteger(slice.issue) || slice.issue < 1) throw new InputError(`${where}.issue: expected an issue number`);
  if (!label(slice.slice)) throw new InputError(`${where}.slice: expected a slice number or name`);
  const key = `${slice.issue}\u0000${slice.slice}`;
  if (seen.has(key)) throw new InputError(`${where}.slice: duplicate slice of one issue`);
  seen.add(key);
}

// qa-coverage.mjs's reasons name notices.notices[0] or qa.records[n]; renamed here to this file's fields.
function rename(message, i) {
  return message.replace(/^notices\.notices\[0\]/, `slices[${i}]`).replace(/^notices:/, "slices:").replace(/^qa\.records/, "records").replace(/^qa:/, "records:");
}

/** Per-slice QA proof at each slice's own notice revision, as counts only. Throws InputError on bad input. */
export function countSliceQa(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.slices)) throw new InputError("slices: expected an array");
  if (!Array.isArray(input.records)) throw new InputError("records: expected an array");
  const seen = new Set();
  const issues = new Set();
  const out = { issues: 0, slices: 0, withProof: 0, withoutProof: 0, reasons: { noRecord: 0, failed: 0, flaky: 0 }, issuesFullyCovered: 0 };
  const gapsByIssue = new Map();
  const qa = { records: input.records };
  const match = (notices, i) => {
    try {
      return checkQa({ notices }, qa);
    } catch (error) {
      if (error instanceof Error && error.constructor.name === "InputError") throw new InputError(rename(error.message, i));
      throw error;
    }
  };
  if (!input.slices.length) match([], 0); // still validates the records
  input.slices.forEach((slice, i) => {
    check(slice, i, seen);
    const r = match([{ issue: slice.issue, sha: slice.sha, window: "after" }], i);
    issues.add(slice.issue);
    out.slices += 1;
    if (r.credited.length) out.withProof += 1;
    else {
      out.withoutProof += 1;
      out.reasons[REASONS[r.gaps[0].reason]] += 1;
      gapsByIssue.set(slice.issue, (gapsByIssue.get(slice.issue) || 0) + 1);
    }
  });
  out.issues = issues.size;
  out.issuesFullyCovered = [...issues].filter((n) => !gapsByIssue.has(n)).length;
  out.status = out.slices ? "measured" : "unmeasured";
  out.share = out.slices ? out.withProof / out.slices : null;
  return out;
}

/** Plain-text report: counts only. */
export function format(r) {
  if (r.status === "unmeasured") return "slice QA: unmeasured (no slice notices)\n";
  const g = r.reasons;
  return [
    `slice QA: ${r.withProof} of ${r.slices} slice notices with QA proof at their own revision, ${r.withoutProof} without (${Math.round(r.share * 100)}%)`,
    `  without proof: ${g.noRecord} no QA record, ${g.failed} failed, ${g.flaky} flaky`,
    `  ${r.issuesFullyCovered} of ${r.issues} issues with proof for every slice`,
    "  (a sibling slice's pass at another head never credits a slice)",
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
    const result = countSliceQa(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`slice-qa: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
