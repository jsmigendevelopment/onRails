#!/usr/bin/env node
// #2968 (slice 3, for #2482): rule 7 ("never weaken a test to make it pass") over the two days around a rule change.
// Each merge supplies the tests at its base and at its head; removed-tests.mjs compares them by title across the whole
// snapshot, so a test that moved to another file counts as kept, not removed. release-days.mjs sets the half-open days
// around the cut, [cut - 24h, cut) and [cut, cut + 24h). It reads only its input file.
//   node scripts/lean/removed-days.mjs [--json] <input.json>
//   e.g. node scripts/lean/removed-days.mjs --json removed-days.json
// Input: { "cut": "<ISO UTC>", "merges": [{ "at": "<ISO UTC merge time>", "base": [<test>], "head": [<test>] }] },
// where each <test> is { "title": "<test title>", "file": "<test file path>" } (what removed-tests.mjs's testsIn
// lists). A merge missing either list is unmeasured, never zero; a day with no merges, or none measured, reports
// removed tests as unknown. Output holds counts only: no titles, paths, times or input text. Exit 2: bad arguments or
// input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { releaseWindows } from "./release-days.mjs";
import { compareTests } from "./removed-tests.mjs";

const USAGE = "usage: removed-days.mjs [--json] <input.json>";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const PERIODS = ["before", "after"];

class InputError extends Error {}

const utc = (value) => (typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN);

/** One merge's test list as [{ title, file }], or undefined when it wasn't supplied. */
function testsOf(value, field) {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new InputError(`${field}: expected an array of { title, file }`);
  return value.map((t, i) => {
    if (!t || typeof t !== "object" || typeof t.title !== "string" || typeof t.file !== "string") {
      throw new InputError(`${field}[${i}]: expected { title, file } strings`);
    }
    return { title: t.title, file: t.file };
  });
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
    if (!merge || typeof merge !== "object") throw new InputError(`${field}: expected { at, base, head }`);
    const at = utc(merge.at);
    if (Number.isNaN(at)) throw new InputError(`${field}.at: expected an ISO UTC time ending in Z`);
    const base = testsOf(merge.base, `${field}.base`);
    const head = testsOf(merge.head, `${field}.head`);
    const period = PERIODS.find((p) => Date.parse(windows[p].start) <= at && at < Date.parse(windows[p].end));
    return { period, comparison: base && head ? compareTests(base, head) : undefined };
  });
}

/** Counts for one day. The test counts are null (unknown) when no merge in it was measured. */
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
    compared: sum((c) => c.base),
    removed: sum((c) => c.removed.length),
    mergesLosingTests: sum((c) => (c.removed.length ? 1 : 0)),
    moved: sum((c) => c.moved),
  };
}

/** Removed tests in the merges of the day before the cut and the day from it. */
export function removedDays(input) {
  const rows = observations(input);
  const [before, after] = PERIODS.map((p) => summarise(rows.filter((r) => r.period === p)));
  const known = before.removed !== null && after.removed !== null;
  return {
    before,
    after,
    difference: {
      removed: known ? after.removed - before.removed : null,
      complete: before.coverage === "complete" && after.coverage === "complete",
    },
    outside: rows.filter((r) => !r.period).length,
  };
}

function formatPeriod(name, p) {
  if (p.coverage === "none") return [`${name}: merges 0, removed tests unknown (no merges)`];
  const coverage = `  coverage: ${p.coverage} (${p.unmeasured} of ${p.merges} merges unmeasured)`;
  if (p.coverage === "unmeasured") return [`${name}: merges ${p.merges}, removed tests unknown (no measured comparison)`, coverage];
  return [
    `${name}: merges ${p.merges}, measured ${p.measured}, removed tests ${p.removed} (in ${p.mergesLosingTests} merges), moved and kept ${p.moved}, base tests ${p.compared}`,
    coverage,
  ];
}

/** Plain-text report: each day, the difference and the merges outside both days. Counts only. */
export function format(result) {
  const d = result.difference;
  const difference = d.removed === null ? "unknown" : `${d.removed}${d.complete ? "" : " (incomplete coverage)"}`;
  return [
    ...formatPeriod("before", result.before),
    ...formatPeriod("after", result.after),
    `difference (after - before): removed tests ${difference}`,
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
    const result = removedDays(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`removed-days: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
