#!/usr/bin/env node
// #3098 slice 4: rule 7 newly skipped tests per slice of a sliced issue. Each slice is its own PR with its own pair of
// test runs, so a skip is attributed to the slice whose pair introduced it: a skip carried forward from before counts
// no slice. The comparison is skipped-tests.mjs's own (measure, unchanged), run on each slice's TAP pair; this only
// groups the results per slice.
//   node scripts/lean/slice-tests.mjs [--json] <slices.json>
// Input: { "slices": [ { "issue": 12, "slice": 1, "before": "before.tap", "after": "after.tap" } ] }
// Each run is the saved output of `node --test --test-reporter=tap`, a path relative to slices.json. A slice missing
// either run (no field, or no file) has no comparison: it counts "unknown", never unaffected. No compared slice (empty
// input, or no slice with both runs) is "unmeasured", never full compliance. Output holds counts only: no issue
// numbers, slice names, paths or test names. Exit 0: report printed. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { measure } from "./skipped-tests.mjs";

const USAGE = "usage: slice-tests.mjs [--json] <slices.json>";
class InputError extends Error {}

const label = (v) => (typeof v === "string" && v.trim()) || (Number.isInteger(v) && v > 0);
const run = (v) => v === undefined || v === null || (typeof v === "string" && v.trim());

function check(slice, i, seen) {
  const where = `slices[${i}]`;
  if (!slice || typeof slice !== "object") throw new InputError(`${where}: expected an object`);
  if (!Number.isInteger(slice.issue) || slice.issue < 1) throw new InputError(`${where}.issue: expected an issue number`);
  if (!label(slice.slice)) throw new InputError(`${where}.slice: expected a slice number or name`);
  for (const k of ["before", "after"]) if (!run(slice[k])) throw new InputError(`${where}.${k}: expected a TAP file path or null`);
  const key = `${slice.issue}\u0000${slice.slice}`;
  if (seen.has(key)) throw new InputError(`${where}.slice: duplicate slice of one issue`);
  seen.add(key);
}

/** Per-slice newly skipped tests, as counts only. `base` is the directory the TAP paths are relative to. */
export function countSliceSkips(input, base = process.cwd()) {
  if (!input || !Array.isArray(input.slices)) throw new InputError("slices: expected an array");
  const seen = new Set();
  const issues = new Set();
  const out = { issues: 0, slices: 0, compared: 0, affected: 0, unaffected: 0, unknown: 0, tests: { compared: 0, newlySkipped: 0, stillSkipped: 0, removed: 0, added: 0 } };
  input.slices.forEach((slice, i) => {
    check(slice, i, seen);
    issues.add(slice.issue);
    out.slices += 1;
    const path = (p) => (p ? resolve(base, p) : undefined);
    let r;
    try { // skipped-tests.mjs reads both runs; its reasons name the window, prefixed here with this slice.
      r = measure(path(slice.before), path(slice.after));
    } catch (error) {
      if (error instanceof Error && /^(before|after): /.test(error.message)) throw new InputError(`slices[${i}].${error.message}`);
      throw error;
    }
    if (r.status !== "measured") return void (out.unknown += 1);
    out.compared += 1;
    for (const k of Object.keys(out.tests)) out.tests[k] += r[k];
    if (r.newlySkipped) out.affected += 1;
    else out.unaffected += 1;
  });
  out.issues = issues.size;
  out.status = out.compared ? "measured" : "unmeasured";
  return out;
}

/** Plain-text report: counts only. */
export function format(r) {
  const t = r.tests;
  const head = r.status === "unmeasured"
    ? "slice skipped tests: unmeasured (no slice has both a before and an after run)"
    : `slice skipped tests: ${r.affected} of ${r.compared} compared slices newly skip a test, ${r.unaffected} do not`;
  return [
    head,
    `  tests: ${t.newlySkipped} newly skipped, ${t.stillSkipped} already skipped, ${t.removed} deleted, ${t.added} added, ${t.compared} in both runs`,
    `  ${r.unknown} of ${r.slices} slices have no comparison (unknown) across ${r.issues} issues`,
    "  (a skip already in a slice's before run is carried forward, never counted; unknown: a run not saved)",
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
    const result = countSliceSkips(JSON.parse(readFileSync(files[0], "utf8")), dirname(resolve(files[0])));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`slice-tests: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
