#!/usr/bin/env node
// #3098 slice 1: ready notices matched to each slice's own revision. Each slice of a sliced issue is its own PR with
// its own head, so its "ready to try" notice is credited only by QA that passed at that slice's sha: a sibling slice's
// pass never credits it. The matching is qa-coverage.mjs's own (checkQa, unchanged: full sha only, a pass and a fail
// at one revision is flaky); this only groups its result per slice and reduces it to counts.
//   node scripts/lean/slice-qa.mjs [--json] <slices.json>
// Input: { "slices":  [ { "issue": 12, "slice": 1, "sha": "<full 40-char sha of the notice's revision>" } ],
//          "records": [ "QA: pass @ <full sha>", "QA: fail @ <full sha>" ] }  (qa-result.mjs's first line, as posted)
// No slice notice (empty input) is "unmeasured", never full coverage. Output holds counts only: no issue numbers,
// slice names, shas or record text. Exit 0: report printed. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkQa } from "./qa-coverage.mjs";

const USAGE = "usage: slice-qa.mjs [--json] <slices.json>";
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

/** Per-slice QA proof for ready notices, as counts only. */
export function countSliceQa(input) {
  if (!input || !Array.isArray(input.slices)) throw new InputError("slices: expected an array");
  if (!Array.isArray(input.records)) throw new InputError("records: expected an array");
  const seen = new Set();
  input.slices.forEach((slice, i) => check(slice, i, seen));
  // One window for every notice: qa-coverage's windows are a before/after split, which a slice report doesn't use.
  const notices = { notices: input.slices.map((s) => ({ issue: s.issue, sha: s.sha, window: "after" })) };
  let r;
  try { // qa-coverage.mjs checks each sha and record line; its reasons name its own fields, renamed here to this input.
    r = checkQa(notices, { records: input.records });
  } catch (error) {
    const m = error instanceof Error && /^(notices\.notices|qa\.records)\[/.exec(error.message);
    if (m) throw new InputError(error.message.replace(/^notices\.notices\[/, "slices[").replace(/^qa\.records\[/, "records["));
    throw error;
  }
  const bySliceCount = new Map();
  for (const s of input.slices) bySliceCount.set(s.issue, (bySliceCount.get(s.issue) || 0) + 1);
  const w = r.windows.after;
  const reasons = { noRecord: 0, failed: 0, flaky: 0 };
  for (const g of r.gaps) reasons[REASONS[g.reason]] += 1;
  return {
    issues: bySliceCount.size,
    slicedIssues: [...bySliceCount.values()].filter((n) => n > 1).length,
    slices: w.notices,
    withProof: w.withProof,
    withoutProof: w.withoutProof,
    reasons,
    share: w.share,
    status: w.measured ? "measured" : "unmeasured",
  };
}

/** Plain-text report: counts only. */
export function format(r) {
  const head = r.status === "unmeasured"
    ? "slice QA: unmeasured (no slice notices)"
    : `slice QA: ${r.withProof} of ${r.slices} slice notices with QA proof at their own revision, ${r.withoutProof} without (${Math.round(r.share * 100)}%)`;
  return [
    head,
    `  without proof: ${r.reasons.noRecord} no QA record, ${r.reasons.failed} failed, ${r.reasons.flaky} flaky`,
    `  across ${r.issues} issues, ${r.slicedIssues} with more than one slice`,
    "  (a sibling slice's pass at another head never credits a slice; a short sha never matches)",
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
