#!/usr/bin/env node
// #2969 slice 2 (for #2482): the fix-round distribution for the same repositories on both release days. The release
// sets the days as release-days.mjs does: [release - 24h, release) and [release, release + 24h). A repository joins the
// paired distribution only when matched-days.mjs would keep it (its observed span covers both days on its own), so
// merges from a repository that reports on one day only are shown as excluded, never mixed into the pair.
// Groups come from fix-round-distribution.mjs, and the paired totals are checked against the matched report.
// It reads only its input file: no network, no logs, no other files. Output holds counts only.
//   node scripts/lean/release-fixes.mjs [--json] <input.json>
//   example input: { "release": "2026-12-02T00:00:00Z", "repositories": [ ...as compare-windows.mjs... ] }
// Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows } from "./compare-windows.mjs";
import { fixRoundDistribution } from "./fix-round-distribution.mjs";
import { matchedDays } from "./matched-days.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: release-fixes.mjs [--json] <input.json>";
const DAYS = ["before", "after"];
const GROUPS = ["zero", "one", "two", "moreThanTwo"];
const LABELS = { zero: "0 rounds", one: "1 round", two: "2 rounds", moreThanTwo: "more than 2 rounds" };

/** matched-days.mjs selection: a repository is kept when compareWindows finds it complete in both windows on its own. */
const coversBoth = (days, repo) => compareWindows({ ...days, repositories: [repo] }).difference.complete;

const minus = (a, b) => ({
  merges: a.merges - b.merges,
  fixRounds: a.fixRounds - b.fixRounds,
  groups: Object.fromEntries(GROUPS.map((g) => [g, a.groups[g] - b.groups[g]])),
});

/**
 * The full and paired distributions per release day, what pairing leaves out, and whether the paired totals agree
 * with matched-days.mjs. With no repository covering both days, paired is null: missing coverage, not zero merges.
 * Throws the helpers' input errors.
 */
export function releaseFixes(input) {
  const days = releaseWindows(input);
  const full = fixRoundDistribution(days);
  const kept = days.repositories.filter((repo) => coversBoth(days, repo));
  const matched = matchedDays(days).matched;
  const pairedDays = kept.length === 0 ? null : fixRoundDistribution({ ...days, repositories: kept });
  const empty = { merges: 0, fixRounds: 0, groups: Object.fromEntries(GROUPS.map((g) => [g, 0])) };
  const excluded = Object.fromEntries(DAYS.map((d) => [d, minus(full[d], pairedDays?.[d] ?? empty)]));
  const reconciles = matched.repositories === kept.length
    && DAYS.every((d) => (pairedDays?.[d].merges ?? 0) === matched[d].merges && (pairedDays?.[d].fixRounds ?? 0) === matched[d].fixRounds);
  return {
    repositories: { paired: kept.length, of: days.repositories.length },
    full,
    paired: pairedDays,
    excluded,
    reconciles,
  };
}

const groupsLine = (d) => GROUPS.map((g) => `${LABELS[g]} ${d.groups[g]}`).join(", ");
const dayLine = (name, d) => `${name}: merged PRs ${d.merges}, fix rounds ${d.fixRounds}; ${groupsLine(d)}`;

/** Plain-text report: counts only. */
export function formatFixes(result) {
  const r = result.repositories;
  const lines = [`paired: ${r.paired} of ${r.of} repositories cover both release days`];
  if (result.paired === null) {
    lines.push("  missing coverage: no repository covers both days, so there is no paired distribution (not zero merges)");
  } else {
    for (const d of DAYS) lines.push(`  ${dayLine(d, result.paired[d])}`);
  }
  lines.push("excluded (reported on one day only or partly observed):");
  for (const d of DAYS) lines.push(`  ${dayLine(d, result.excluded[d])}`);
  lines.push("full (every supplied repository):");
  for (const d of DAYS) lines.push(`  ${dayLine(d, result.full[d])}`);
  lines.push(result.reconciles ? "totals reconcile with the matched report" : "totals do NOT reconcile with the matched report");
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
    const result = releaseFixes(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatFixes(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`release-fixes: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
