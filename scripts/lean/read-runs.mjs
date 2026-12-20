#!/usr/bin/env node
// #3011 slice 1 (for #2481, #2482): verified issue reads on the two observed days around a release. Each supplied run
// log carries an explicit run start; the run goes to the day its start falls in, using release-days.mjs's UTC windows
// [release - 24h, release) and [release, release + 24h). Each log is counted by worker-reads.mjs's runReads, unchanged,
// so a day's totals equal `worker-reads.mjs --json` over that day's logs. Runs are also shown by kind: verified (only
// trust.mjs lookups), unverified (at least one direct read) and no-lookup (no issue lookup, such as a write-only run).
// A run with no start, an unreadable log or a day with no runs is listed as missing evidence and the comparison is
// "incomplete": an absent observation never counts as a pass. It reads only its input file and the logs it names.
//   node scripts/lean/read-runs.mjs [--json] <input.json>
// Input: { "release": "<ISO UTC>", "runs": [ { "start": "<ISO UTC>", "log": "<path, relative to the input file>" } ] }
// Output holds counts only: no commands, paths or bodies; a run is named by its position in "runs". Exit 2: bad input.
//
// Worked example. runs.json, next to three saved logs:
//   { "release": "2026-12-18T12:00:00Z", "runs": [
//     { "start": "2026-12-17T12:00:00Z", "log": "a.jsonl" },  // trust.mjs --issue 41      -> before, verified
//     { "start": "2026-12-18T12:00:00Z", "log": "b.jsonl" },  // gh issue view 41          -> after, unverified
//     { "start": "2026-12-19T11:59:59Z", "log": "c.jsonl" } ] } // a label write only        -> after, no-lookup
//   $ node scripts/lean/read-runs.mjs runs.json
//   Verified issue reads by run start around the release 2026-12-18T12:00:00.000Z (counts only).
//   before [2026-12-17T12:00:00.000Z, 2026-12-18T12:00:00.000Z): 1 runs (1 verified, 0 unverified, 0 no-lookup); 0 unverified of 1 lookups
//   after [2026-12-18T12:00:00.000Z, 2026-12-19T12:00:00.000Z): 2 runs (0 verified, 1 unverified, 1 no-lookup); 1 unverified of 1 lookups
//   outside both days: 0 runs
//   comparison: complete
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { releaseWindows } from "./release-days.mjs";
import { runReads } from "./worker-reads.mjs";

const USAGE = "usage: read-runs.mjs [--json] <input.json>";
const DAYS = ["before", "after"];
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

export class InputError extends Error {}

/** "verified", "unverified" or "no-lookup" for one run's runReads counts. */
export function runKind(run) {
  if (run.unverified > 0) return "unverified";
  return run.verified > 0 ? "verified" : "no-lookup";
}

const emptyDay = (window) => ({
  ...window,
  runs: [],
  total: { lookups: 0, verified: 0, unverified: 0 },
  kinds: { verified: 0, unverified: 0, "no-lookup": 0 },
});

/**
 * The comparison for one input. `readLog(path)` returns a log's text, or undefined when it can't be read; paths are
 * already resolved. Each day's `runs` and `total` have the shape of a worker-reads.mjs window.
 */
export function readRuns(input, readLog) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new InputError("input: expected { release, runs }");
  if (input.release === undefined) throw new InputError("release: missing; it sets both days");
  let windows;
  try { ({ windows } = releaseWindows({ release: input.release })); } catch (e) { throw new InputError(e.message); }
  if (!Array.isArray(input.runs)) throw new InputError("runs: expected a list of { start, log }");
  const days = Object.fromEntries(DAYS.map((d) => [d, emptyDay(windows[d])]));
  const missing = [];
  let outside = 0;
  input.runs.forEach((entry, i) => {
    const name = `run ${i + 1}`;
    if (!entry || typeof entry !== "object") { missing.push(`${name}: not a { start, log } entry`); return; }
    const start = typeof entry.start === "string" && UTC.test(entry.start) ? Date.parse(entry.start) : NaN;
    if (Number.isNaN(start)) { missing.push(`${name}: no run start (an ISO UTC time ending in Z), so it fits no day`); return; }
    const day = DAYS.find((d) => start >= Date.parse(days[d].start) && start < Date.parse(days[d].end));
    if (!day) { outside += 1; return; }
    const text = typeof entry.log === "string" && entry.log ? readLog(entry.log) : undefined;
    if (text === undefined) { missing.push(`${name}: no readable run log, so its ${day} reads are unmeasured`); return; }
    const run = runReads(text);
    const d = days[day];
    d.runs.push(run);
    for (const k of Object.keys(d.total)) d.total[k] += run[k];
    d.kinds[runKind(run)] += 1;
  });
  for (const d of DAYS) if (!days[d].runs.length) missing.push(`${d}: no measured run starts in this day`);
  return {
    release: new Date(Date.parse(windows.after.start)).toISOString(),
    before: days.before,
    after: days.after,
    outside,
    missing,
    comparison: missing.length ? "incomplete" : "complete",
  };
}

/** Plain-text report, counts only. */
export function format(result) {
  const lines = [`Verified issue reads by run start around the release ${result.release} (counts only).`];
  for (const name of DAYS) {
    const d = result[name];
    const k = d.kinds;
    lines.push(`${name} [${d.start}, ${d.end}): ${d.runs.length} runs (${k.verified} verified, ${k.unverified} unverified, ${k["no-lookup"]} no-lookup); ${d.total.unverified} unverified of ${d.total.lookups} lookups`);
  }
  lines.push(`outside both days: ${result.outside} runs`);
  for (const m of result.missing) lines.push(`missing evidence: ${m}`);
  lines.push(`comparison: ${result.comparison}`);
  return `${lines.join("\n")}\n`;
}

/** Reads a log file relative to `base`; undefined when it is absent or not a file. */
export function fileReader(base) {
  return (path) => {
    const full = resolve(base, path);
    if (!existsSync(full) || !statSync(full).isFile()) return undefined;
    return readFileSync(full, "utf8");
  };
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    let input;
    try { input = JSON.parse(readFileSync(files[0], "utf8")); } catch (e) {
      throw new InputError(e?.code === "ENOENT" ? "input file not found" : "input is not valid JSON");
    }
    const result = readRuns(input, fileReader(dirname(resolve(files[0]))));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    // The reason names a field, never the input's values.
    process.stderr.write(`read-runs: ${error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
