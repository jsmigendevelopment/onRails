#!/usr/bin/env node
// #2670 (for #2481, #2482): splits each 24-hour window's merged PRs into those with zero, one, two and more than two
// completed fix rounds. It reads the same input as compare-windows.mjs and counts with its counter, so a PR, a round,
// a replayed record and a refusal mean exactly what they mean there, and the totals agree with that day report.
//   node scripts/lean/fix-round-distribution.mjs [--json] <input.json>
// It only reads its input file: no network, no logs, no other files. Output holds counts only: no names, titles,
// paths or identities. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InputError, parseInput, roundCounts } from "./compare-windows.mjs";

const USAGE = "usage: fix-round-distribution.mjs [--json] <input.json>";
const GROUPS = ["zero", "one", "two", "moreThanTwo"];
const LABELS = { zero: "0 rounds", one: "1 round", two: "2 rounds", moreThanTwo: "more than 2 rounds" };

function distribution(counts) {
  const groups = Object.fromEntries(GROUPS.map((g) => [g, 0]));
  for (const n of counts) groups[GROUPS[Math.min(n, 3)]] += 1;
  return { merges: counts.length, fixRounds: counts.reduce((sum, n) => sum + n, 0), groups };
}

/** Per window: merged PRs, their completed fix rounds and the four groups. Throws InputError on bad input. */
export function fixRoundDistribution(input) {
  const { windows, repos } = parseInput(input);
  return Object.fromEntries(Object.entries(windows).map(([name, w]) => [name, distribution(roundCounts(repos, w))]));
}

/** Plain-text report: counts only. */
export function format(result) {
  const lines = Object.entries(result).map(([name, d]) => {
    const groups = GROUPS.map((g) => `${LABELS[g]} ${d.groups[g]}`).join(", ");
    return `${name}: merged PRs ${d.merges}, fix rounds ${d.fixRounds}; ${groups}`;
  });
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
    const result = fixRoundDistribution(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`fix-round-distribution: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
