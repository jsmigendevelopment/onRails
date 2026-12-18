#!/usr/bin/env node
// #2665 (for #2481, #2482): the two measured days around an actual release. From a release instant in UTC it builds the
// adjacent 24-hour windows, [release - 24h, release) and [release, release + 24h), and passes them with the supplied
// repository observations, observed spans unchanged, to compare-windows.mjs. It reads only its input file.
//   node scripts/lean/release-days.mjs [--json] <input.json>
// Input: { "release": "<ISO UTC>", "repositories": [ ...as compare-windows.mjs... ] }. A "windows" field is refused:
// the release sets them. The compare-windows report is printed unchanged, then the merges over both days.
// Output holds counts and rates only. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows, format } from "./compare-windows.mjs";

const USAGE = "usage: release-days.mjs [--json] <input.json>";
const DAY_MS = 24 * 3600000;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

class InputError extends Error {}

const iso = (ms) => new Date(ms).toISOString();

/** The compare-windows input for a release: the day before it and the day from it. Throws InputError on bad input. */
export function releaseWindows(input) {
  if (!input || typeof input !== "object") throw new InputError("input: expected { release, repositories }");
  if (input.windows !== undefined) throw new InputError("windows: not accepted; the release sets both windows");
  const release = typeof input.release === "string" && UTC.test(input.release) ? Date.parse(input.release) : NaN;
  if (Number.isNaN(release)) throw new InputError("release: expected an ISO UTC time ending in Z");
  return {
    windows: {
      before: { start: iso(release - DAY_MS), end: iso(release) },
      after: { start: iso(release), end: iso(release + DAY_MS) },
    },
    repositories: input.repositories,
  };
}

/** The compare-windows result for the two release days, plus the merges counted over both. */
export function releaseDays(input) {
  const result = compareWindows(releaseWindows(input));
  return { ...result, total: { merges: result.before.merges + result.after.merges } };
}

/** Plain-text report: the compare-windows report unchanged, then the total over both days. */
export function formatRelease(result) {
  return `${format(result)}total (both days): merges ${result.total.merges}\n`;
}

// compare-windows.mjs doesn't export its InputError class, so its bad-input errors are recognised by class name.
const isInputError = (error) => error?.constructor?.name === "InputError" || error instanceof SyntaxError || error?.code === "ENOENT";

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = releaseDays(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatRelease(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`release-days: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
