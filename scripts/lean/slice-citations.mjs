#!/usr/bin/env node
// #3098 slice 3: rule 4 citations per slice of a sliced issue. Each slice is its own PR, so a decision file a slice
// changes is attributed to that slice alone: a sibling slice citing the decision never credits it, and a sibling that
// changes no decision file is excluded (skipped), not counted. The counting is decision-citations.mjs's own
// (countCitations, unchanged), run on each slice's PR record; this only groups the results per slice.
//   node scripts/lean/slice-citations.mjs [--json] <slices.json>
// Input: { "slices": [ { "issue": 12, "slice": 1, "changed": ["path", ...], "body": "..." | null } ] }
// A slice whose body the record doesn't hold counts "unknown", never missing. No eligible slice (empty input, or no
// slice changed a decision file) is "unmeasured", never full compliance. Output holds counts only: no issue numbers,
// ids, paths or body text. Exit 0: report printed. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { countCitations } from "./decision-citations.mjs";

const USAGE = "usage: slice-citations.mjs [--json] <slices.json>";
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

/** Per-slice attribution of decision citations, as counts only. */
export function countSliceCitations(input) {
  if (!input || !Array.isArray(input.slices)) throw new InputError("slices: expected an array");
  const seen = new Set();
  const issues = new Set();
  const out = { issues: 0, slices: 0, eligible: 0, skipped: 0, slicesMatching: 0, slicesMissing: 0, slicesUnknown: 0, citations: { matching: 0, missing: 0, unknown: 0 } };
  input.slices.forEach((slice, i) => {
    check(slice, i, seen);
    issues.add(slice.issue);
    let r;
    try { // decision-citations.mjs checks changed and body; its reasons name records[0], renamed here to this slice.
      r = countCitations({ records: [{ changed: slice.changed, body: slice.body }] });
    } catch (error) {
      if (error instanceof Error && /^records\[0\]/.test(error.message)) throw new InputError(error.message.replace(/^records\[0\]/, `slices[${i}]`));
      throw error;
    }
    out.slices += 1;
    if (!r.eligible) return void (out.skipped += 1);
    out.eligible += 1;
    for (const k of ["matching", "missing", "unknown"]) out.citations[k] += r[k];
    // A slice with any missing citation is missing; else any unknown is unknown; else every citation matched.
    if (r.missing) out.slicesMissing += 1;
    else if (r.unknown) out.slicesUnknown += 1;
    else out.slicesMatching += 1;
  });
  out.issues = issues.size;
  out.status = out.eligible ? "measured" : "unmeasured";
  return out;
}

/** Plain-text report: counts only. */
export function format(r) {
  const c = r.citations;
  const head = r.status === "unmeasured"
    ? "slice citations: unmeasured (no slice changed a decision file)"
    : `slice citations: ${r.slicesMissing} of ${r.eligible} eligible slices missing a citation, ${r.slicesMatching} matching, ${r.slicesUnknown} unknown`;
  return [
    head,
    `  citations: ${c.matching} matching, ${c.missing} missing, ${c.unknown} unknown`,
    `  ${r.skipped} of ${r.slices} slices changed no decision file (excluded) across ${r.issues} issues`,
    "  (a sibling slice's citation never credits the slice that changed the decision; unknown: body not recorded)",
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
    const result = countSliceCitations(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`slice-citations: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
