#!/usr/bin/env node
// #3059 slice 3 (for #2482): how much work merged without a fix round on each release day. The release sets the days as
// release-days.mjs does: [release - 24h, release) and [release, release + 24h). Each merged PR's completed fix rounds
// come from compare-windows.mjs roundCounts; a first pass is a merged PR with zero. A day is measured only over the
// repositories whose observed span covers that whole day. Merges from a repository that doesn't are missing evidence:
// counted as unmeasured, never credited as first passes and kept out of the denominator. With no repository covering a
// day, the day is unavailable (null), not zero. It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/release-first-pass.mjs [--json] <input.json>
//   example input: { "release": "2026-12-02T00:00:00Z", "repositories": [ ...as compare-windows.mjs... ] }
// Output holds counts and shares only: no names, titles, paths or identities. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows, parseInput, roundCounts } from "./compare-windows.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: release-first-pass.mjs [--json] <input.json>";
const DAYS = ["before", "after"];

const round3 = (n) => Math.round(n * 1000) / 1000;

/** compare-windows.mjs coverage: the repository, on its own, is complete for that day. */
const covers = (days, raw, day) => compareWindows({ ...days, repositories: [raw] })[day].coverage.complete;

function measureDay(days, parsed, windows, day) {
  const covered = [];
  const uncovered = [];
  days.repositories.forEach((raw, i) => (covers(days, raw, day) ? covered : uncovered).push(parsed[i]));
  const unmeasured = { repositories: uncovered.length, merges: roundCounts(uncovered, windows[day]).length };
  const repositories = { covered: covered.length, of: parsed.length };
  if (covered.length === 0) {
    return { available: false, repositories, merges: null, firstPass: null, fixRounds: null, firstPassShare: null, fixRoundsPerMergedPr: null, unmeasured };
  }
  const counts = roundCounts(covered, windows[day]);
  const merges = counts.length;
  const firstPass = counts.filter((n) => n === 0).length;
  const fixRounds = counts.reduce((sum, n) => sum + n, 0);
  return {
    available: true,
    repositories,
    merges,
    firstPass,
    fixRounds,
    firstPassShare: merges === 0 ? null : round3(firstPass / merges),
    fixRoundsPerMergedPr: merges === 0 ? null : round3(fixRounds / merges),
    unmeasured,
  };
}

/** The first-pass measure for each release day. Throws the helpers' input errors. */
export function releaseFirstPass(input) {
  const days = releaseWindows(input);
  const { windows, repos } = parseInput(days);
  return Object.fromEntries(DAYS.map((day) => [day, measureDay(days, repos, windows, day)]));
}

const value = (n) => (n === null ? "undefined (no merged PRs)" : String(n));

/** Plain-text report: counts and shares only. */
export function formatFirstPass(result) {
  const lines = [];
  for (const name of DAYS) {
    const d = result[name];
    if (d.available) {
      lines.push(`${name}: first pass ${d.firstPass} of ${d.merges} merged PRs (share ${value(d.firstPassShare)}), fix rounds ${d.fixRounds}, fix rounds/merged PR ${value(d.fixRoundsPerMergedPr)}`);
      lines.push(`  sample: ${d.merges} merged PRs from ${d.repositories.covered} of ${d.repositories.of} repositories covering the day`);
    } else {
      lines.push(`${name}: unavailable (no repository covers this day)`);
    }
    if (d.unmeasured.repositories > 0) {
      lines.push(`  missing evidence: ${d.unmeasured.merges} merged PRs from ${d.unmeasured.repositories} repositories not observed for the whole day, not counted`);
    }
  }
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
    const result = releaseFirstPass(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatFirstPass(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`release-first-pass: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
