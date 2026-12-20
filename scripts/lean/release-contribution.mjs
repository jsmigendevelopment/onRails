#!/usr/bin/env node
// #3059 slice 2 (for #2482): how much of each release day's matched merge rate comes from its busiest repository.
// The release sets the days as release-days.mjs does: [release - 24h, release) and [release, release + 24h). Merges
// are counted by matched-days.mjs, once on the full input and once on each matched repository alone. The largest
// single-repository count over the matched count is the busiest share. A repository that doesn't cover both days on
// its own is left out of the matched counts and shown only as merges outside the match.
// It reads only its input file: no network, no logs, no other files. Output holds counts, rates and shares only, never
// repository names, and never says which repository is the busiest.
//   node scripts/lean/release-contribution.mjs [--json] <input.json>
//   example input: { "release": "2026-12-02T00:00:00Z", "repositories": [ ...as compare-windows.mjs... ] }
// A day is unavailable, and left out of the measured days, when no repository covers both days or the day has no
// matched merges: there is no share to report, which is not a share of zero. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { matchedDays } from "./matched-days.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: release-contribution.mjs [--json] <input.json>";
const DAYS = ["before", "after"];
const round1 = (n) => Math.round(n * 10) / 10;

/** matched-days.mjs keeps a repository when it is matched on its own; the per-repository input is that one repository. */
const alone = (days, repo) => matchedDays({ ...days, repositories: [repo] }).matched;

/**
 * Per release day: matched merges and rate, the busiest matched repository's merges and share, merges outside the
 * match, and whether the per-repository counts add up to the matched count. Throws the helpers' input errors.
 */
export function releaseContribution(input) {
  const days = releaseWindows(input);
  const { full, matched } = matchedDays(days);
  const singles = days.repositories.map((repo) => alone(days, repo)).filter((m) => m.repositories === 1);
  const result = { repositories: { matched: matched.repositories, of: matched.of } };
  for (const d of DAYS) {
    const counts = singles.map((m) => m[d].merges);
    const merges = matched.repositories === 0 ? 0 : matched[d].merges;
    const base = { outsideMatch: full[d].merges - merges, reconciles: counts.reduce((a, n) => a + n, 0) === merges };
    if (matched.repositories === 0) {
      result[d] = { available: false, reason: "no repository covers both days", ...base };
    } else if (merges === 0) {
      result[d] = { available: false, reason: "no matched merges on this day", merges: 0, ...base };
    } else {
      const largest = Math.max(...counts);
      result[d] = {
        available: true,
        merges,
        mergesPerHour: matched[d].mergesPerHour,
        largest: { merges: largest, sharePercent: round1((largest / merges) * 100) },
        ...base,
      };
    }
  }
  result.measured = { days: DAYS.filter((d) => result[d].available).length, of: DAYS.length };
  return result;
}

function dayLine(name, d) {
  const outside = `merges outside the match ${d.outsideMatch}`;
  if (!d.available) return `${name}: unavailable (${d.reason}); ${outside}`;
  return `${name}: matched merges ${d.merges}, merges/hour ${d.mergesPerHour}, busiest repository ${d.largest.merges} merges `
    + `(${d.largest.sharePercent}% of matched); ${outside}`;
}

/** Plain-text report: counts, rates and shares only. */
export function formatContribution(result) {
  const r = result.repositories;
  const lines = [`matched: ${r.matched} of ${r.of} repositories cover both release days`];
  for (const d of DAYS) lines.push(`  ${dayLine(d, result[d])}`);
  lines.push(`measured days: ${result.measured.days} of ${result.measured.of}`);
  const reconciles = DAYS.every((d) => result[d].reconciles);
  lines.push(reconciles ? "per-repository counts reconcile with the matched report" : "per-repository counts do NOT reconcile with the matched report");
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
    const result = releaseContribution(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatContribution(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`release-contribution: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
