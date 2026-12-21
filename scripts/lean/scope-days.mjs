#!/usr/bin/env node
// #2968 slice 2 (for #2482): rule 6 ("stay inside the fence") over the two merge days around its rule change. Each
// supplied merge is credited to its day by release-days.mjs's half-open intervals, [cut - 24h, cut) and [cut, cut + 24h),
// then module-scope.mjs gives each day's in, out and unknown counts unchanged. It reads only its input file: no network,
// no logs, no other files.
//   node scripts/lean/scope-days.mjs [--json | --cells] <input.json>
//   e.g. node scripts/lean/scope-days.mjs --json merges.json
// --cells (#3661) prints the "Stay inside the fence" row's Before and After cells for docs/lean-core.md's Compliance
// table: "<in scope> held, <out of scope> broke" counted by change, or "pending" for a day not observed whole or with no
// known change. Unknown changes stay out of the cells, on their own line.
// Input: { "cut": "<ISO UTC>", "observed": { "start": "<ISO UTC>", "end": "<ISO UTC>" },
//          "changes": [ { "merged": "<ISO UTC>", "modules": "src/cart" | ["src/cart"] | null, "files": [...] | null } ] }
// "cut" is the instant the rule change took effect. "observed" is the span the supplied merges cover: a day it doesn't
// cover whole (or a missing "observed") is unmeasured, never a zero. A merge exactly at the cut belongs to the day from
// it; one outside both days is only counted as outside. A change with no declared modules or no file list is unknown.
// Output holds counts and rates only: no filenames, numbers or names. Fixtures demonstrate the calculation; real
// measurements stay pending until both days are available. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { releaseWindows } from "./release-days.mjs";
import { format as formatScope, moduleScope, scopeOf } from "./module-scope.mjs";

const USAGE = "usage: scope-days.mjs [--json | --cells] <input.json>";
const ITEM = "Stay inside the fence";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const DAYS = ["before", "after"];

class InputError extends Error {}

function instant(value, where) {
  const ms = typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) throw new InputError(`${where}: expected an ISO UTC time ending in Z`);
  return ms;
}

/** The two days as millisecond spans, from release-days.mjs with the cut as the release. */
function days(cut) {
  if (typeof cut !== "string") throw new InputError("cut: expected an ISO UTC time ending in Z");
  let windows;
  try {
    ({ windows } = releaseWindows({ release: cut }));
  } catch (error) {
    if (error?.constructor?.name === "InputError") throw new InputError("cut: expected an ISO UTC time ending in Z");
    throw error;
  }
  return Object.fromEntries(DAYS.map((d) => [d, { start: Date.parse(windows[d].start), end: Date.parse(windows[d].end), iso: windows[d] }]));
}

function observedSpan(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object") throw new InputError("observed: expected { start, end }");
  const span = { start: instant(value.start, "observed.start"), end: instant(value.end, "observed.end") };
  if (span.end < span.start) throw new InputError("observed: end is before start");
  return span;
}

const covers = (span, w) => span !== null && span.start <= w.start && span.end >= w.end;
const inDay = (at, w) => at >= w.start && at < w.end;
const round3 = (n) => Math.round(n * 1000) / 1000;

/** The rule 6 comparison for one input. Throws InputError (or module-scope's) on bad input. */
export function scopeDays(input) {
  if (!input || typeof input !== "object") throw new InputError("input: expected { cut, observed, changes }");
  const windows = days(input.cut);
  const observed = observedSpan(input.observed);
  if (!Array.isArray(input.changes)) throw new InputError("changes: expected a list");
  const byDay = { before: [], after: [] };
  let outsideDays = 0;
  input.changes.forEach((change, i) => {
    if (!change || typeof change !== "object") throw new InputError(`changes[${i}]: expected an object`);
    const at = instant(change.merged, `changes[${i}].merged`);
    scopeOf(change, `changes[${i}]`); // module-scope's own checks, so a bad field names its place in this input
    const day = DAYS.find((d) => inDay(at, windows[d]));
    if (day) byDay[day].push({ modules: change.modules, files: change.files });
    else outsideDays += 1;
  });
  const covered = Object.fromEntries(DAYS.map((d) => [d, covers(observed, windows[d])]));
  // A day without coverage goes to module-scope as a missing window, so it reports unmeasured rather than zero.
  const report = moduleScope({ windows: Object.fromEntries(DAYS.map((d) => [d, covered[d] ? byDay[d] : null])) });
  const rate = (d) => report.windows[d].inRate ?? null;
  const both = DAYS.every((d) => rate(d) !== null);
  return {
    cut: windows.after.iso.start,
    days: Object.fromEntries(DAYS.map((d) => [d, windows[d].iso])),
    ...report,
    outsideDays,
    difference: { inRate: both ? round3(rate("after") - rate("before")) : null },
  };
}

/** Plain-text report: the days, module-scope's per-day lines unchanged, then what fell outside and the difference. */
export function format(result) {
  const d = result.days;
  const diff = result.difference.inRate;
  return [
    `cut ${result.cut}: before [${d.before.start}, ${d.before.end}), after [${d.after.start}, ${d.after.end})\n`,
    formatScope({ windows: result.windows }),
    `outside both days: ${result.outsideDays} changes (not counted)\n`,
    `difference (after - before): in-scope rate ${diff === null ? "not comparable (a day is unmeasured or has no known changes)" : diff}\n`,
  ].join("");
}

/** The Compliance row's Before and After cells, with each day's unknown changes kept out of them. */
export function cells(result) {
  const cell = (d) => {
    const m = result.windows[d];
    return m.unmeasured || m.in + m.out === 0 ? "pending" : `${m.in} held, ${m.out} broke`;
  };
  const unknown = (d) => (result.windows[d].unmeasured ? 0 : result.windows[d].unknown);
  return { item: ITEM, before: cell("before"), after: cell("after"), unknown: { before: unknown("before"), after: unknown("after") } };
}

/** The cells in table order, then the unknowns outside them. */
export function formatCells(c) {
  return `${c.item} | ${c.before} | ${c.after}\nunknown changes, not in the cells: before ${c.unknown.before}, after ${c.unknown.after}\n`;
}

// module-scope.mjs and release-days.mjs don't export their InputError classes, so bad input is recognised by class name.
const isInputError = (error) => error?.constructor?.name === "InputError" || error instanceof SyntaxError || error?.code === "ENOENT";

function main(argv) {
  const mode = ["--json", "--cells"].includes(argv[0]) ? argv[0] : null;
  const files = mode ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = scopeDays(JSON.parse(readFileSync(files[0], "utf8")));
    const out = { "--json": () => `${JSON.stringify(result, null, 2)}\n`, "--cells": () => formatCells(cells(result)) }[mode];
    process.stdout.write(out ? out() : format(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`scope-days: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
