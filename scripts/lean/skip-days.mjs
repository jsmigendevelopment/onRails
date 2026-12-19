#!/usr/bin/env node
// #2968 (slice 4, for #2482): rule 7 ("never weaken a test to make it pass") over the two days around a rule change.
// Each merge supplies its saved pair of TAP runs, before and after the change; skipped-tests.mjs compares them, so a
// skip that was already there is not counted again. release-days.mjs sets the half-open days around the cut,
// [cut - 24h, cut) and [cut, cut + 24h). It reads only its input file.
//   node scripts/lean/skip-days.mjs [--json] <input.json>
//   e.g. node scripts/lean/skip-days.mjs --json skip-days.json
// Input: { "cut": "<ISO UTC>", "merges": [{ "at": "<ISO UTC merge time>", "before": "<TAP>", "after": "<TAP>" }] }.
// Each TAP is the text of `node --test --test-reporter=tap`. A merge missing either run is unmeasured, never zero; a
// day with no merges, or none measured, reports newly skipped as unknown. Output holds counts only: no test names,
// times or input text. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { releaseWindows } from "./release-days.mjs";
import { compareRuns, parseTap } from "./skipped-tests.mjs";

const USAGE = "usage: skip-days.mjs [--json] <input.json>";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const PERIODS = ["before", "after"];

class InputError extends Error {}

const utc = (value) => (typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN);

/** One merge's saved run as a parsed TAP map, or undefined when it wasn't supplied. */
function tapOf(value, field) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new InputError(`${field}: expected TAP text`);
  const tests = parseTap(value);
  if (!tests.size) throw new InputError(`${field}: no TAP test lines (run node --test --test-reporter=tap)`);
  return tests;
}

/** The day each merge belongs to and its comparison. Throws InputError on bad input. */
function observations(input) {
  if (!input || typeof input !== "object") throw new InputError("input: expected { cut, merges }");
  const cut = utc(input.cut);
  if (Number.isNaN(cut)) throw new InputError("cut: expected an ISO UTC time ending in Z");
  if (!Array.isArray(input.merges)) throw new InputError("merges: expected an array");
  const { windows } = releaseWindows({ release: input.cut });
  return input.merges.map((merge, i) => {
    const field = `merges[${i}]`;
    if (!merge || typeof merge !== "object") throw new InputError(`${field}: expected { at, before, after }`);
    const at = utc(merge.at);
    if (Number.isNaN(at)) throw new InputError(`${field}.at: expected an ISO UTC time ending in Z`);
    const before = tapOf(merge.before, `${field}.before`);
    const after = tapOf(merge.after, `${field}.after`);
    const period = PERIODS.find((p) => Date.parse(windows[p].start) <= at && at < Date.parse(windows[p].end));
    return { period, comparison: before && after ? compareRuns(before, after) : undefined };
  });
}

/** Counts for one day. The skip counts are null (unknown) when no merge in it was measured. */
function summarise(rows) {
  const measured = rows.filter((r) => r.comparison).map((r) => r.comparison);
  const merges = rows.length;
  const coverage = !merges ? "none" : !measured.length ? "unmeasured" : measured.length < merges ? "partial" : "complete";
  const sum = (pick) => (measured.length ? measured.reduce((n, c) => n + pick(c), 0) : null);
  return {
    merges,
    measured: measured.length,
    unmeasured: merges - measured.length,
    coverage,
    compared: sum((c) => c.compared),
    newlySkipped: sum((c) => c.newlySkipped.length),
    mergesAddingSkips: sum((c) => (c.newlySkipped.length ? 1 : 0)),
    stillSkipped: sum((c) => c.stillSkipped.length),
  };
}

/** Newly skipped tests in the merges of the day before the cut and the day from it. */
export function skipDays(input) {
  const rows = observations(input);
  const [before, after] = PERIODS.map((p) => summarise(rows.filter((r) => r.period === p)));
  const known = before.newlySkipped !== null && after.newlySkipped !== null;
  return {
    before,
    after,
    difference: {
      newlySkipped: known ? after.newlySkipped - before.newlySkipped : null,
      complete: before.coverage === "complete" && after.coverage === "complete",
    },
    outside: rows.filter((r) => !r.period).length,
  };
}

function formatPeriod(name, p) {
  if (p.coverage === "none") return [`${name}: merges 0, newly skipped unknown (no merges)`];
  const coverage = `  coverage: ${p.coverage} (${p.unmeasured} of ${p.merges} merges unmeasured)`;
  if (p.coverage === "unmeasured") return [`${name}: merges ${p.merges}, newly skipped unknown (no measured comparison)`, coverage];
  return [
    `${name}: merges ${p.merges}, measured ${p.measured}, newly skipped ${p.newlySkipped} (in ${p.mergesAddingSkips} merges), already skipped ${p.stillSkipped}`,
    coverage,
  ];
}

/** Plain-text report: each day, the difference and the merges outside both days. Counts only. */
export function format(result) {
  const d = result.difference;
  const difference = d.newlySkipped === null ? "unknown" : `${d.newlySkipped}${d.complete ? "" : " (incomplete coverage)"}`;
  return [
    ...formatPeriod("before", result.before),
    ...formatPeriod("after", result.after),
    `difference (after - before): newly skipped ${difference}`,
    `outside both days: merges ${result.outside}`,
    "",
  ].join("\n");
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = skipDays(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`skip-days: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
