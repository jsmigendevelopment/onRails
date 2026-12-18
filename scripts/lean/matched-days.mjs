#!/usr/bin/env node
// #2545 (for #2481, #2482): the compare-windows report plus a matched comparison over only the repositories whose
// observed span covers both 24-hour windows, so a repository that started reporting on day two can't inflate the change.
// It reads the same input as compare-windows.mjs and only that file: no network, no logs, no other files.
//   node scripts/lean/matched-days.mjs [--json] <input.json>
// The full report, missing coverage included, is printed unchanged first. Output holds counts and rates only.
// Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows, format } from "./compare-windows.mjs";

const USAGE = "usage: matched-days.mjs [--json] <input.json>";

/** A repository covers both days when compareWindows finds its coverage complete in both windows on its own. */
const coversBoth = (input, repo) => compareWindows({ ...input, repositories: [repo] }).difference.complete;

/** The full comparison and the matched one. Throws compareWindows' input errors. */
export function matchedDays(input) {
  const full = compareWindows(input);
  const kept = input.repositories.filter((repo) => coversBoth(input, repo));
  return {
    full,
    matched: { repositories: kept.length, of: input.repositories.length, ...compareWindows({ ...input, repositories: kept }) },
  };
}

/** Plain-text report: the full compare-windows report, then the matched comparison. Counts and rates only. */
export function formatMatched(result) {
  const m = result.matched;
  const head = `matched comparison: ${m.repositories} of ${m.of} repositories cover both days`;
  if (m.repositories === 0) return `${format(result.full)}${head}; nothing to compare\n`;
  const body = format(m).trimEnd().split("\n").map((line) => `  ${line}`).join("\n");
  return `${format(result.full)}${head}\n${body}\n`;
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
    const result = matchedDays(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatMatched(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`matched-days: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
