#!/usr/bin/env node
// #3011 slice 4 (for #2481, #2482): review verdict recording on the two observed days around a release. Each supplied
// run log carries an explicit run start; the run goes to the day its start falls in, using release-days.mjs's UTC
// windows [release - 24h, release) and [release, release + 24h). Each log is counted by usage.mjs's callsInLine and
// countCall, unchanged, and only the review-verdict-present row is kept, so a day's held, broke and unknown equal that
// row of `usage.mjs --stdout` over that day's logs. Held: a review post carried a verdict line. Broke: it didn't.
// Unknown: the post's text was in a body file the log doesn't hold. This measures only whether a verdict was recorded:
// it says nothing about approval or merge eligibility, and an approve and a request-changes verdict count the same.
// Runs are also shown by kind: held, broke, unknown (the run's worst outcome) and no-review (no review post).
// A run with no start, an unreadable log, a day with no runs, or a day with no held or broken observation is listed
// as missing evidence and the comparison is "incomplete": an absent observation never counts as a pass. It reads only
// its input file and the logs it names.
//   node scripts/lean/verdict-runs.mjs [--json] <input.json>
// Input: { "release": "<ISO UTC>", "runs": [ { "start": "<ISO UTC>", "log": "<path, relative to the input file>" } ] }
// Output holds counts only: no commands, paths or bodies; a run is named by its position in "runs". Exit 2: bad input.
//
// Worked example. runs.json, next to three saved logs:
//   { "release": "2026-12-18T12:00:00Z", "runs": [
//     { "start": "2026-12-17T12:00:00Z", "log": "a.jsonl" },  // comment "review: approve @ <sha>"  -> before, held
//     { "start": "2026-12-18T12:00:00Z", "log": "b.jsonl" },  // comment "review looks fine"       -> after, broke
//     { "start": "2026-12-19T11:59:59Z", "log": "c.jsonl" } ] } // review comment -F body=@file    -> after, unknown
//   $ node scripts/lean/verdict-runs.mjs runs.json
//   Review verdict recording by run start around the release 2026-12-18T12:00:00.000Z (counts only; not approval or merge eligibility).
//   before [2026-12-17T12:00:00.000Z, 2026-12-18T12:00:00.000Z): 1 runs (1 held, 0 broke, 0 unknown, 0 no-review); verdicts 1 held, 0 broke, 0 unknown
//   after [2026-12-18T12:00:00.000Z, 2026-12-19T12:00:00.000Z): 2 runs (0 held, 1 broke, 1 unknown, 0 no-review); verdicts 0 held, 1 broke, 1 unknown
//   outside both days: 0 runs
//   comparison: complete
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { releaseWindows } from "./release-days.mjs";
import { callsInLine, countCall, emptyCounts } from "./usage.mjs";

export const RULE = "review-verdict-present";
const USAGE = "usage: verdict-runs.mjs [--json] <input.json>";
const DAYS = ["before", "after"];
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

export class InputError extends Error {}

/** One run log's review-verdict-present counts, { held, broke, unknown }, as usage.mjs counts them. */
export function runVerdicts(text) {
  const counts = emptyCounts([]);
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    for (const call of callsInLine(line)) countCall(counts, call);
  }
  return { ...counts.rules[RULE] };
}

/** "broke", "unknown", "held" or "no-review" for one run's counts: its worst outcome. */
export function runKind(run) {
  if (run.broke > 0) return "broke";
  if (run.unknown > 0) return "unknown";
  return run.held > 0 ? "held" : "no-review";
}

const emptyDay = (window) => ({
  ...window,
  runs: [],
  total: { held: 0, broke: 0, unknown: 0 },
  kinds: { held: 0, broke: 0, unknown: 0, "no-review": 0 },
});

/**
 * The comparison for one input. `readLog(path)` returns a log's text, or undefined when it can't be read; paths are
 * already resolved. Each day's `total` has the shape of usage.mjs's review-verdict-present row.
 */
export function verdictRuns(input, readLog) {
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
    if (text === undefined) { missing.push(`${name}: no readable run log, so its ${day} verdicts are unmeasured`); return; }
    const run = runVerdicts(text);
    const d = days[day];
    d.runs.push(run);
    for (const k of Object.keys(d.total)) d.total[k] += run[k];
    d.kinds[runKind(run)] += 1;
  });
  for (const d of DAYS) {
    const day = days[d];
    if (!day.runs.length) missing.push(`${d}: no measured run starts in this day`);
    else if (day.total.held + day.total.broke === 0) {
      missing.push(`${d}: no review post with a known verdict outcome (${day.total.unknown} unknown), so recording is unmeasured`);
    }
  }
  return {
    rule: RULE,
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
  const lines = [`Review verdict recording by run start around the release ${result.release} (counts only; not approval or merge eligibility).`];
  for (const name of DAYS) {
    const d = result[name];
    const k = d.kinds;
    const t = d.total;
    lines.push(`${name} [${d.start}, ${d.end}): ${d.runs.length} runs (${k.held} held, ${k.broke} broke, ${k.unknown} unknown, ${k["no-review"]} no-review); verdicts ${t.held} held, ${t.broke} broke, ${t.unknown} unknown`);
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
    const result = verdictRuns(input, fileReader(dirname(resolve(files[0]))));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    // The reason names a field, never the input's values.
    process.stderr.write(`verdict-runs: ${error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
