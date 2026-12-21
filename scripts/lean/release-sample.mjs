#!/usr/bin/env node
// #2969 slice 4 (for #2482): how many merged PRs the paired release-day result leaves out. From the release-days.mjs
// input it counts every supplied repository over the two half-open days around the release, [release - 24h, release)
// and [release, release + 24h), with release-days.mjs, and the repositories that cover both full days with
// matched-days.mjs. The difference per day is what the paired result omits. Records are counted by compare-windows.mjs'
// original rules: a pull request once per repository and number at its earliest merge, only completed fix rounds,
// replayed and refused records count for nothing. No repository covering both days means the paired result is missing,
// never zero. It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/release-sample.mjs [--json] <input.json>
// Example: node scripts/lean/release-sample.mjs --json release.json
// Input: { "release": "<ISO UTC>", "repositories": [ ...as compare-windows.mjs... ] }, as release-days.mjs reads it.
// Output holds counts only: no names, paths or identifiers. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { matchedDays } from "./matched-days.mjs";
import { releaseDays, releaseWindows } from "./release-days.mjs";

const USAGE = "usage: release-sample.mjs [--json] <input.json>";
const DAYS = ["before", "after"];

const counts = (w) => ({ merges: w.merges, fixRounds: w.fixRounds });

/**
 * Full and paired counts per release day and what pairing omits. paired is null when no repository covers both days:
 * the paired result is missing, so every full merge is omitted. Throws the helpers' input errors.
 */
export function releaseSample(input) {
  const full = releaseDays(input);
  const { matched } = matchedDays(releaseWindows(input));
  const paired = matched.repositories === 0 ? null : Object.fromEntries(DAYS.map((d) => [d, counts(matched[d])]));
  const omitted = Object.fromEntries(DAYS.map((d) => [d, {
    merges: full[d].merges - (paired?.[d].merges ?? 0),
    fixRounds: full[d].fixRounds - (paired?.[d].fixRounds ?? 0),
  }]));
  return {
    repositories: { paired: matched.repositories, of: matched.of },
    full: Object.fromEntries(DAYS.map((d) => [d, { ...counts(full[d]), coverage: full[d].coverage }])),
    paired,
    omitted,
  };
}

function fullCoverage(c) {
  if (c.repositories === 0) return "coverage missing (no repositories supplied)";
  return c.missing === 0 ? "coverage complete" : `coverage missing for ${c.missing} of ${c.repositories} repositories`;
}

/** Plain-text report: counts only. */
export function formatSample(result) {
  const r = result.repositories;
  const lines = [`paired: ${r.paired} of ${r.of} repositories cover both release days`];
  for (const d of DAYS) {
    const f = result.full[d];
    const p = result.paired?.[d];
    const o = result.omitted[d];
    lines.push(`${d}: full merged PRs ${f.merges} (${fullCoverage(f.coverage)}), paired ${p ? p.merges : "missing"}, omitted ${o.merges}`);
    lines.push(`  fix rounds: full ${f.fixRounds}, paired ${p ? p.fixRounds : "missing"}, omitted ${o.fixRounds}`);
  }
  if (result.paired === null) lines.push("missing coverage: no repository covers both days, so there is no paired result (not zero merges)");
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
    const result = releaseSample(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatSample(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`release-sample: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
