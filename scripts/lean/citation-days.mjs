#!/usr/bin/env node
// #2968 slice 1 (for #2482): rule 4 citations on the two days around a rule change. From a cut instant in UTC it takes
// release-days.mjs's half-open days, [cut - 24h, cut) and [cut, cut + 24h), puts each supplied merge on the day its
// merge time falls in, and counts that day's citations with decision-citations.mjs: a changed decision file is
// "matching" when the PR body cites its exact id, "missing" when it doesn't, "unknown" when the record holds no body.
// A merge that changes no decision file is observed on its day but kept out of the denominator. A day with no
// eligible merge is "unmeasured", never a zero. A merge outside both days is counted only as "outside".
// It reads only its input file.
//   node scripts/lean/citation-days.mjs [--json | --cells] <input.json>
//   e.g. node scripts/lean/citation-days.mjs --json /tmp/rule4-days.json
// --cells (#3661) prints the "Record decisions when made" row's Before and After cells for docs/lean-core.md's
// Compliance table: "<matching> held, <missing> broke" per decision file, or "pending" when the day has no matching or
// missing file. Unknown citations stay out of the cells, on their own line.
// Input: { "cut": "<ISO UTC>", "records": [ { "merged": "<ISO UTC>", "changed": ["path", ...], "body": "..." | null } ] }.
// A record's "window" is refused: the cut sets the days. Output holds counts only: no ids, paths or body text.
// Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { countCitations, WINDOWS } from "./decision-citations.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: citation-days.mjs [--json | --cells] <input.json>";
const ITEM = "Record decisions when made";
// The same UTC form release-days.mjs accepts for its release instant.
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

class InputError extends Error {}

const instant = (value) => (typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN);

function check(record, i) {
  const where = `records[${i}]`;
  if (!record || typeof record !== "object") throw new InputError(`${where}: expected an object`);
  if (Number.isNaN(instant(record.merged))) throw new InputError(`${where}.merged: expected an ISO UTC time ending in Z`);
  if (record.window !== undefined) throw new InputError(`${where}.window: not accepted; the cut sets both days`);
  if (!Array.isArray(record.changed) || record.changed.some((p) => typeof p !== "string")) {
    throw new InputError(`${where}.changed: expected an array of paths`);
  }
  if (record.body !== undefined && record.body !== null && typeof record.body !== "string") {
    throw new InputError(`${where}.body: expected a string or null`);
  }
}

/** The day [start, end) holding `ms`, or null when it is outside both. */
function dayOf(windows, ms) {
  return WINDOWS.find((w) => Date.parse(windows[w].start) <= ms && ms < Date.parse(windows[w].end)) ?? null;
}

/** Each day's merges, the ones that changed no decision file, and its citation counts or "unmeasured". */
export function citationDays(input) {
  if (!input || typeof input !== "object") throw new InputError("input: expected { cut, records }");
  if (Number.isNaN(instant(input.cut))) throw new InputError("cut: expected an ISO UTC time ending in Z");
  if (!Array.isArray(input.records)) throw new InputError("records: expected an array");
  const { windows } = releaseWindows({ release: input.cut });
  const byDay = Object.fromEntries(WINDOWS.map((w) => [w, []]));
  let outside = 0;
  input.records.forEach((record, i) => {
    check(record, i);
    const day = dayOf(windows, instant(record.merged));
    if (day) byDay[day].push({ changed: record.changed, body: record.body });
    else outside += 1;
  });
  const days = {};
  for (const w of WINDOWS) {
    const { eligible, matching, missing, unknown, skipped } = countCitations({ records: byDay[w] });
    days[w] = { merges: byDay[w].length, skipped, citations: eligible ? { eligible, matching, missing, unknown } : "unmeasured" };
  }
  return { windows, days, outside };
}

const citations = (c) =>
  c === "unmeasured" ? "citations unmeasured" : `${c.eligible} eligible PRs: ${c.matching} matching, ${c.missing} missing, ${c.unknown} unknown citations`;

/** Plain-text report: counts only. */
export function format(result) {
  const out = ["decision citations by merge day:"];
  for (const w of WINDOWS) {
    const d = result.days[w];
    out.push(`  ${w}: ${d.merges} merges, ${d.skipped} changed no decision file; ${citations(d.citations)}`);
  }
  out.push(`  ${result.outside} merges outside both days`);
  out.push("  (unmeasured: no merge that day changed a decision file; unknown: the record doesn't hold the PR body)");
  return `${out.join("\n")}\n`;
}

const known = (c) => (c === "unmeasured" ? 0 : c.matching + c.missing);

/** The Compliance row's Before and After cells, with each day's unknown citations kept out of them. */
export function cells(result) {
  const cell = (w) => {
    const c = result.days[w].citations;
    // A day holding only unknown bodies has no observation: it stays pending, never "0 held, 0 broke".
    return known(c) ? `${c.matching} held, ${c.missing} broke` : "pending";
  };
  const unknown = (w) => (result.days[w].citations === "unmeasured" ? 0 : result.days[w].citations.unknown);
  return { item: ITEM, before: cell("before"), after: cell("after"), unknown: { before: unknown("before"), after: unknown("after") } };
}

/** The cells in table order, then the unknowns outside them. */
export function formatCells(c) {
  return `${c.item} | ${c.before} | ${c.after}\nunknown citations, not in the cells: before ${c.unknown.before}, after ${c.unknown.after}\n`;
}

function main(argv) {
  const mode = ["--json", "--cells"].includes(argv[0]) ? argv[0] : null;
  const files = mode ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = citationDays(JSON.parse(readFileSync(files[0], "utf8")));
    const out = { "--json": () => `${JSON.stringify(result, null, 2)}\n`, "--cells": () => formatCells(cells(result)) }[mode];
    process.stdout.write(out ? out() : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`citation-days: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
