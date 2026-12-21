#!/usr/bin/env node
// #2969 slice 3 (for #2482): how many comparable projects improved or regressed on each metric across the release.
// From the release-days.mjs input it builds the two half-open days around the release, [release - 24h, release) and
// [release, release + 24h), and runs compare-windows.mjs on each repository alone. Only a repository whose observed
// span covers both full days is comparable; the rest are left out, by count only. For each comparable repository each
// metric is counted separately as improved, unchanged or worse: more merges per hour is better, fewer completed fix
// rounds per merged PR is better. A rate that is undefined on either day (no merged PRs) is unmeasured, never unchanged.
// The aggregate change over the comparable repositories is shown beside the counts, so a flat total that hides
// opposite moves is visible. No comparable repository means the evidence is missing, never zero. It reads only its
// input file.
//   node scripts/lean/release-pairs.mjs [--json] <input.json>
// Example: node scripts/lean/release-pairs.mjs --json release.json
// Input: { "release": "<ISO UTC>", "repositories": [ ...as compare-windows.mjs... ] }, as release-days.mjs reads it.
// Output holds counts and rates only: no names, paths or identifiers. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows } from "./compare-windows.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: release-pairs.mjs [--json] <input.json>";
// The sign that counts as improved for each metric's after - before difference.
const METRICS = { mergesPerHour: 1, fixRoundsPerMergedPr: -1 };

const tally = () => ({ improved: 0, unchanged: 0, worse: 0, unmeasured: 0 });

/** improved, unchanged, worse or unmeasured, for one metric's after - before difference (null when undefined). */
function direction(difference, better) {
  if (difference === null) return "unmeasured";
  if (difference === 0) return "unchanged";
  return Math.sign(difference) === better ? "improved" : "worse";
}

/** Per-metric direction counts over the repositories that cover both full release days. Throws the helpers' input errors. */
export function releasePairs(input) {
  const { windows, repositories } = releaseWindows(input);
  compareWindows({ windows, repositories }); // validates the whole input: records, spans, repeated names
  const counts = { mergesPerHour: tally(), fixRoundsPerMergedPr: tally() };
  const comparable = [];
  for (const repo of repositories) {
    const r = compareWindows({ windows, repositories: [repo] });
    if (!r.difference.complete) continue;
    comparable.push(repo);
    for (const [metric, better] of Object.entries(METRICS)) counts[metric][direction(r.difference[metric], better)] += 1;
  }
  const measured = comparable.length > 0;
  const total = measured ? compareWindows({ windows, repositories: comparable }).difference : null;
  return {
    repositories: repositories.length,
    comparable: comparable.length,
    leftOut: repositories.length - comparable.length,
    measured,
    ...counts,
    aggregate: total && { mergesPerHour: total.mergesPerHour, fixRoundsPerMergedPr: total.fixRoundsPerMergedPr },
  };
}

const line = (c) => `improved ${c.improved}, unchanged ${c.unchanged}, worse ${c.worse}, unmeasured ${c.unmeasured}`;
const signed = (n) => (n === null ? "undefined (a day has no merged PRs)" : `${n > 0 ? "+" : ""}${n}`);

/** Plain-text report: counts and rates only. */
export function formatPairs(r) {
  const head = `${r.comparable} of ${r.repositories} repositories cover both full days`;
  if (!r.measured) return `release pairs: missing (${head}); nothing is compared\n`;
  const lines = [
    `release pairs: ${head} (${r.leftOut} left out)`,
    `  merges/hour: ${line(r.mergesPerHour)}`,
    `  fix rounds/merged PR: ${line(r.fixRoundsPerMergedPr)}`,
    `  aggregate over those repositories (after - before): merges/hour ${signed(r.aggregate.mergesPerHour)}, ` +
      `fix rounds/merged PR ${signed(r.aggregate.fixRoundsPerMergedPr)}`,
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
    const result = releasePairs(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatPairs(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`release-pairs: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
