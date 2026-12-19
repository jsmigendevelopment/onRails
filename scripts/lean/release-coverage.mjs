#!/usr/bin/env node
// #2969 slice 1 (for #2482): how many projects have both full release days. From the release-days.mjs input it builds
// the two half-open days around the release, [release - 24h, release) and [release, release + 24h), and asks
// compare-windows.mjs, one repository at a time, whether that repository's observed span covers each whole day.
// Each repository is counted once: both days, before only, after only or neither. A partial day is not a full day.
// A repository observed from exactly the release covers only the day after; one observed until exactly the release
// covers only the day before. No repositories means coverage is missing, never zero. It reads only its input file.
//   node scripts/lean/release-coverage.mjs [--json] <input.json>
// Example: node scripts/lean/release-coverage.mjs --json release.json
// Input: { "release": "<ISO UTC>", "repositories": [ ...as compare-windows.mjs... ] }, as release-days.mjs reads it.
// Output holds counts only: no names, paths or identifiers. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows } from "./compare-windows.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: release-coverage.mjs [--json] <input.json>";

/** Which full release days one repository covers, as compareWindows reports it for that repository alone. */
function category(windows, repo) {
  const r = compareWindows({ windows, repositories: [repo] });
  const before = r.before.coverage.complete;
  const after = r.after.coverage.complete;
  if (before && after) return "both";
  if (before) return "beforeOnly";
  if (after) return "afterOnly";
  return "neither";
}

/** Counts of repositories by the full release days they cover. Throws the helpers' input errors. */
export function releaseCoverage(input) {
  const { windows, repositories } = releaseWindows(input);
  compareWindows({ windows, repositories }); // validates the whole input: records, spans, repeated names
  const counts = { both: 0, beforeOnly: 0, afterOnly: 0, neither: 0 };
  for (const repo of repositories) counts[category(windows, repo)] += 1;
  const supplied = repositories.length;
  return {
    repositories: supplied,
    ...counts,
    measured: supplied > 0,
    complete: supplied > 0 && counts.both === supplied,
  };
}

/** Plain-text report: counts only. */
export function formatCoverage(r) {
  if (!r.measured) return "release coverage: missing (no repositories supplied); no full day is observed\n";
  const lines = [
    `release coverage: ${r.repositories} repositories supplied`,
    `  both full days: ${r.both}`,
    `  day before only: ${r.beforeOnly}`,
    `  day after only: ${r.afterOnly}`,
    `  neither full day: ${r.neither}`,
    r.complete
      ? "  complete: every repository covers both full days"
      : `  incomplete: ${r.repositories - r.both} of ${r.repositories} repositories lack a full day`,
  ];
  return `${lines.join("\n")}\n`;
}

// The helpers don't share one InputError class, so bad-input errors are recognised by class name.
const isInputError = (error) => error?.constructor?.name === "InputError" || error instanceof SyntaxError || error?.code === "ENOENT";

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = releaseCoverage(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatCoverage(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`release-coverage: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
