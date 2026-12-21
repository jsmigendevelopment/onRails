#!/usr/bin/env node
// #3101 slice 4: the two required M1 throughput measures, merges per hour and fix rounds per merged PR, side by side in
// one before/after comparison, read from one saved matched-days.mjs input with no hand transcription. matched-days.mjs
// (used as is, defaults untouched) gives the matched comparison over the repositories that cover both days; this shows
// each measure with its own numerator and denominator per window and the change. A measure with no sample stays
// unmeasured (null), never zero: fix rounds per merged PR in a window with no merges, and both measures when no
// repository covers both days. Output holds counts and rates only: no names, titles, paths or identities.
// It only reads the one file it is given: no network, no logs, no git, no writes.
//   node scripts/lean/result-throughput.mjs [--json] <matched-days-input.json>
// Example (run from the repo root, with a saved matched-days input):
//   node scripts/lean/result-throughput.mjs --json saved/matched-days-input.json
// Exit 0: both measures measured in both windows. Exit 1: the report printed, but a measure is unmeasured (no
// repository covers both days, or a window has no merged PR). Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { matchedDays } from "./matched-days.mjs";

const USAGE = "usage: result-throughput.mjs [--json] <matched-days-input.json>";
const NAMES = ["before", "after"];
/** compare-windows.mjs measures fixed 24-hour windows. */
const HOURS = 24;

class InputError extends Error {}

const round3 = (n) => Math.round(n * 1000) / 1000;
const change = (a, b) => (a === null || b === null ? null : round3(b - a));

/** One window's side of a measure: the rate and the counts it came from, or null when there is no sample. */
function side(value, numerator, denominator) {
  return { value, numerator, denominator };
}

/** The comparison of both measures over matched-days' matched repositories. Throws InputError on bad input. */
export function resultThroughput(input) {
  let result;
  try {
    result = matchedDays(input);
  } catch (error) {
    // compare-windows.mjs' InputError is recognised by class name, as matched-days.mjs does; anything else stays loud.
    if (error?.constructor?.name !== "InputError") throw error;
    throw new InputError(error.message, { cause: error });
  }
  const m = result.matched;
  const sampled = m.repositories > 0;
  const perHour = Object.fromEntries(NAMES.map((n) => [n, side(sampled ? m[n].mergesPerHour : null, m[n].merges, HOURS)]));
  const perPr = Object.fromEntries(NAMES.map((n) => [n, side(sampled ? m[n].fixRoundsPerMergedPr : null, m[n].fixRounds, m[n].merges)]));
  const measures = [
    { measure: "mergesPerHour", numerator: "merged PRs", denominator: "hours", ...perHour, change: change(perHour.before.value, perHour.after.value) },
    { measure: "fixRoundsPerMergedPr", numerator: "completed fix rounds", denominator: "merged PRs", ...perPr, change: change(perPr.before.value, perPr.after.value) },
  ];
  const unmeasured = measures.flatMap((x) => NAMES.filter((n) => x[n].value === null).map((n) => `${x.measure}.${n}`));
  return {
    sample: { repositories: m.repositories, of: m.of, hoursPerWindow: HOURS },
    complete: unmeasured.length === 0,
    unmeasured,
    measures,
  };
}

/** The plain-text display: one row per measure with its counts, then whether the comparison is complete. */
export function format(result) {
  const s = result.sample;
  const value = (v) => (v === null ? "unmeasured" : String(v));
  const signed = (v) => (v === null ? "unmeasured" : `${v > 0 ? "+" : ""}${v}`);
  const cell = (x) => `${value(x.value)} (${x.numerator}/${x.denominator})`;
  const lines = [
    `M1 throughput, matched days: ${s.repositories} of ${s.of} repositories cover both ${s.hoursPerWindow}-hour windows`,
    "",
  ];
  const labels = { mergesPerHour: "merges per hour", fixRoundsPerMergedPr: "fix rounds per merged PR" };
  for (const x of result.measures) {
    lines.push(`${labels[x.measure]}: before ${cell(x.before)}, after ${cell(x.after)}, change ${signed(x.change)}`);
    lines.push(`  counts: ${x.numerator} / ${x.denominator}`);
  }
  lines.push("", result.complete
    ? "Complete: both measures are measured in both windows."
    : `Incomplete: unmeasured ${result.unmeasured.join(", ")}.`);
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = resultThroughput(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.complete ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`result-throughput: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
