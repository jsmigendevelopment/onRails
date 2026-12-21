#!/usr/bin/env node
// #2967 slice 1: QA proof that was available when each "ready to try" notice went out, compared over the day before a
// rule change and the day from it. The windows are release-days.mjs's half-open days around the cut; each notice is
// judged by qa-coverage.mjs's checkQa with only the records of its own project that existed at the notice's instant, so a
// pass recorded later earns no credit. Offline: it reads the one file it is given and decides nothing.
//   node scripts/lean/qa-days.mjs [--json | --cells] <input.json>
// --cells (#3661) prints the "qa" row's Before and After cells for docs/lean-core.md's Compliance table:
// "<with proof when sent> held, <without> broke", or "pending" for a day with no notices.
// Input: { "cut": "<ISO UTC>",
//          "notices": [ { "project": "p", "issue": 12, "sha": "<full sha>", "at": "<ISO UTC>" } ],
//          "records": [ { "project": "p", "at": "<ISO UTC>", "line": "QA: pass|fail @ <full sha>" } ] }
// A record stamped at the notice's own instant counts as available. A notice outside both days is counted as outside.
// A day with no notices is "unmeasured", never 0%. Output holds counts and rates only: no projects, issues or shas.
// Exit 0: report printed. Exit 2: bad input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkQa } from "./qa-coverage.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: qa-days.mjs [--json | --cells] <input.json>";
const ITEM = "qa";
const PERIODS = ["before", "after"];
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
// Why a notice had no proof when it went out. "passed later" is the stale case: proof arrived after the notice.
const REASONS = {
  "no QA record at this revision": "no record",
  "QA failed at this revision": "failed",
  "QA flaky at this revision": "flaky",
};

class InputError extends Error {}

function time(value, where) {
  const ms = typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) throw new InputError(`${where}: expected an ISO UTC time ending in Z`);
  return ms;
}

function project(value, where) {
  if (typeof value !== "string" || value.trim() === "") throw new InputError(`${where}: expected a project name`);
  return value;
}

function entries(input, field) {
  if (!Array.isArray(input[field])) throw new InputError(`${field}: expected a list`);
  return input[field].map((item, i) => {
    if (!item || typeof item !== "object") throw new InputError(`${field}[${i}]: expected an object`);
    return { item, where: `${field}[${i}]` };
  });
}

function parse(input) {
  if (!input || typeof input !== "object") throw new InputError("input: expected { cut, notices, records }");
  time(input.cut, "cut"); // checked here so a bad cut is reported as "cut", not as release-days' "release"
  const notices = entries(input, "notices").map(({ item, where }) => ({
    project: project(item.project, `${where}.project`),
    at: time(item.at, `${where}.at`),
    issue: item.issue,
    sha: item.sha,
  }));
  const records = entries(input, "records").map(({ item, where }) => ({
    project: project(item.project, `${where}.project`),
    at: time(item.at, `${where}.at`),
    line: item.line,
  }));
  return { cut: input.cut, notices, records };
}

/** The period a time falls in, using the half-open days [start, end), or null outside both. */
function periodOf(ms, windows) {
  return PERIODS.find((p) => Date.parse(windows[p].start) <= ms && ms < Date.parse(windows[p].end)) ?? null;
}

/** checkQa's verdict for one notice given a set of records: null when credited, else checkQa's gap reason. */
function verdict(notice, lines, period) {
  const one = { notices: [{ issue: notice.issue, sha: notice.sha, window: period }] };
  const result = checkQa(one, { records: lines });
  return result.credited.length === 1 ? null : result.gaps[0].reason;
}

const emptyPeriod = () => ({ notices: 0, covered: 0, uncovered: 0, reasons: { "no record": 0, "passed later": 0, failed: 0, flaky: 0 } });

/** Counts per day of notices with QA proof available at their own instant. Throws InputError on bad input. */
export function qaDays(input) {
  const { cut, notices, records } = parse(input);
  const { windows } = releaseWindows({ release: cut });
  // Validate every record line and every notice once, through checkQa's own parser, before any time filtering.
  checkQa({ notices: notices.map((n) => ({ issue: n.issue, sha: n.sha, window: "after" })) }, { records: records.map((r) => r.line) });
  const periods = Object.fromEntries(PERIODS.map((p) => [p, emptyPeriod()]));
  let outside = 0;
  for (const n of notices) {
    const period = periodOf(n.at, windows);
    if (!period) {
      outside += 1;
      continue;
    }
    const own = records.filter((r) => r.project === n.project);
    const reason = verdict(n, own.filter((r) => r.at <= n.at).map((r) => r.line), period);
    const c = periods[period];
    c.notices += 1;
    if (!reason) {
      c.covered += 1;
      continue;
    }
    c.uncovered += 1;
    const later = reason === "no QA record at this revision" && !verdict(n, own.map((r) => r.line), period);
    c.reasons[later ? "passed later" : REASONS[reason]] += 1;
  }
  for (const p of PERIODS) {
    const c = periods[p];
    c.measured = c.notices > 0;
    c.share = c.measured ? c.covered / c.notices : null;
  }
  return { windows, periods, outside };
}

/** Plain-text report: one line per day, then the notices outside both days. */
export function format(result) {
  const lines = PERIODS.map((p) => {
    const c = result.periods[p];
    const span = `${p} [${result.windows[p].start}, ${result.windows[p].end})`;
    if (!c.measured) return `${span}: unmeasured (no notices)`;
    const why = Object.entries(c.reasons).filter(([, n]) => n > 0).map(([r, n]) => `${r} ${n}`).join(", ");
    const tail = why ? `; without proof: ${why}` : "";
    return `${span}: notices ${c.notices}, with QA proof when sent ${c.covered}, without ${c.uncovered} (${Math.round(c.share * 100)}%)${tail}`;
  });
  lines.push(`outside both days: ${result.outside}`);
  return `${lines.join("\n")}\n`;
}

/** The Compliance row's Before and After cells. */
export function cells(result) {
  const cell = (p) => {
    const c = result.periods[p];
    return c.measured ? `${c.covered} held, ${c.uncovered} broke` : "pending";
  };
  return { item: ITEM, before: cell("before"), after: cell("after") };
}

/** The cells in table order. */
export const formatCells = (c) => `${c.item} | ${c.before} | ${c.after}\n`;

// qa-coverage.mjs and release-days.mjs don't export their InputError classes, so theirs are recognised by class name.
const isInputError = (error) => error?.constructor?.name === "InputError" || error instanceof SyntaxError || error?.code === "ENOENT";

function main(argv) {
  const mode = ["--json", "--cells"].includes(argv[0]) ? argv[0] : null;
  const files = mode ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = qaDays(JSON.parse(readFileSync(files[0], "utf8")));
    const out = { "--json": () => `${JSON.stringify(result, null, 2)}\n`, "--cells": () => formatCells(cells(result)) }[mode];
    process.stdout.write(out ? out() : format(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`qa-days: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
