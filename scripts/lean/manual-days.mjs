#!/usr/bin/env node
// #2967 slice 2: actual manual runs against bare page-load claims, compared over the day before a rule change and the
// day from it. The windows are release-days.mjs's half-open days around the cut; each report goes to the day its own
// time falls in, and manual-coverage.mjs's countWindow judges it, so a claim with no complete Input | Expected | Actual |
// Result row is an undocumented check (never a pass), and a run with any failed row is a failure (never a pass).
// Offline: it reads the one file it is given. Report text is data: nothing from it is run, followed or printed.
//   node scripts/lean/manual-days.mjs [--json | --cells] <input.json>
// --cells (#3663 slice 3) prints the compliance-table cells for test-by-hand-as-the-user in table order (item, Before,
// After). The documentation count is one observation per report: a complete run (pass, fail or unknown) held, a bare
// claim broke. Run results sit on their own row as product outcomes, so a failed run is shown as a failure and never
// read as a broken rule, and a documented run is never read as a passing test. A day with no reports is "pending".
// Input: { "cut": "<ISO UTC>", "reports": [ { "at": "<ISO UTC>", "text": "<report markdown>" } ] }
// A report stamped exactly at the cut belongs to the after day. A report outside both days is counted as outside.
// A day with no reports is "unmeasured", never 0 runs. Output holds counts only. Exit 0: report printed. Exit 2: bad input.
// Example (run from the repo root):
//   printf '%s' '{"cut":"2026-12-10T12:00:00Z","reports":[
//     {"at":"2026-12-10T09:00:00Z","text":"Checked it by hand: the page loaded."},
//     {"at":"2026-12-10T15:00:00Z","text":"| Input | Expected | Actual | Result |\n|---|---|---|---|\n| 2 min | 2 min | 0 min | fail |"}]}' > /tmp/manual-days.json
//   node scripts/lean/manual-days.mjs /tmp/manual-days.json
//   # before [...]: reports 1, documented runs 0 (pass 0, fail 0, unknown 0), undocumented checks 1
//   # after [...]: reports 1, documented runs 1 (pass 0, fail 1, unknown 0), undocumented checks 0
//   node scripts/lean/manual-days.mjs --cells /tmp/manual-days.json
//   # | test-by-hand-as-the-user: documentation | 0 held, 1 broke | 1 held, 0 broke |
//   # | test-by-hand-as-the-user: run results (not compliance) | no documented runs | 0 pass, 1 fail, 0 unknown |
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { countWindow } from "./manual-coverage.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: manual-days.mjs [--json | --cells] <input.json>";
const ITEM = "test-by-hand-as-the-user";
const PERIODS = ["before", "after"];
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

class InputError extends Error {}

function time(value, where) {
  const ms = typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) throw new InputError(`${where}: expected an ISO UTC time ending in Z`);
  return ms;
}

function parse(input) {
  if (!input || typeof input !== "object") throw new InputError("input: expected { cut, reports }");
  time(input.cut, "cut"); // checked here so a bad cut is reported as "cut", not as release-days' "release"
  if (!Array.isArray(input.reports)) throw new InputError("reports: expected a list");
  const reports = input.reports.map((item, i) => {
    const where = `reports[${i}]`;
    if (!item || typeof item !== "object") throw new InputError(`${where}: expected an object`);
    if (typeof item.text !== "string") throw new InputError(`${where}.text: expected the report text`);
    return { at: time(item.at, `${where}.at`), text: item.text };
  });
  return { cut: input.cut, reports };
}

/** The period a time falls in, using the half-open days [start, end), or null outside both. */
function periodOf(ms, windows) {
  return PERIODS.find((p) => Date.parse(windows[p].start) <= ms && ms < Date.parse(windows[p].end)) ?? null;
}

/** Counts per day of documented manual runs (pass, fail, unknown) and undocumented checks. Throws InputError on bad input. */
export function manualDays(input) {
  const { cut, reports } = parse(input);
  const { windows } = releaseWindows({ release: cut });
  const texts = Object.fromEntries(PERIODS.map((p) => [p, []]));
  let outside = 0;
  for (const r of reports) {
    const period = periodOf(r.at, windows);
    if (period) texts[period].push(r.text);
    else outside += 1;
  }
  const periods = Object.fromEntries(PERIODS.map((p) => [p, countWindow(texts[p])]));
  return { windows, periods, outside };
}

/** Plain-text report: one line per day, then the reports outside both days. */
export function format(result) {
  const lines = PERIODS.map((p) => {
    const c = result.periods[p];
    const span = `${p} [${result.windows[p].start}, ${result.windows[p].end})`;
    if (!c.measured) return `${span}: unmeasured (no reports)`;
    return `${span}: reports ${c.reports}, documented runs ${c.runs} (pass ${c.pass}, fail ${c.fail}, unknown ${c.unknown}), undocumented checks ${c.noRun}`;
  });
  lines.push(`outside both days: ${result.outside}`);
  return `${lines.join("\n")}\n`;
}

/** The compliance-table cells in table order: one row per item, with its Before and After cells. */
export function cells(result) {
  const cell = (p, show) => {
    const c = result.periods[p];
    return c.measured ? show(c) : "pending";
  };
  const row = (item, show) => ({ item, before: cell("before", show), after: cell("after", show) });
  return [
    // Documentation: every report is one observation. A complete run held the rule, whatever its result; a claim broke it.
    row(`${ITEM}: documentation`, (c) => `${c.runs} held, ${c.noRun} broke`),
    // Product outcomes of the documented runs, kept apart so a failed run stays a failure, not a broken rule.
    row(`${ITEM}: run results (not compliance)`, (c) => (c.runs === 0 ? "no documented runs" : `${c.pass} pass, ${c.fail} fail, ${c.unknown} unknown`)),
  ];
}

/** The cells as a Markdown table (Item | Before | After), then the reports outside both days. */
export function formatCells(result) {
  const rows = cells(result).map((r) => `| ${r.item} | ${r.before} | ${r.after} |`);
  return `${["| Item | Before | After |", "|---|---|---|", ...rows].join("\n")}\noutside both days: ${result.outside}\n`;
}

// release-days.mjs doesn't export its InputError class, so its bad-input errors are recognised by class name.
const isInputError = (error) => error?.constructor?.name === "InputError" || error instanceof SyntaxError || error?.code === "ENOENT";

function main(argv) {
  const mode = argv[0] === "--json" || argv[0] === "--cells" ? argv[0] : null;
  const files = mode ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = manualDays(JSON.parse(readFileSync(files[0], "utf8")));
    const out = { "--json": () => `${JSON.stringify(result, null, 2)}\n`, "--cells": () => formatCells(result) }[mode];
    process.stdout.write(out ? out() : format(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`manual-days: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
