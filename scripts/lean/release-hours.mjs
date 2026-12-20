#!/usr/bin/env node
// #3059 slice 1 (for #2482): which hours account for a change in merge rate across the two release days. The release
// sets the days as release-days.mjs does: [release - 24h, release) and [release, release + 24h), each split into 24
// half-open UTC hours [start + h, start + h + 1h). Merges are counted with compare-windows.mjs (roundCounts: one per
// repository and number, at its earliest merge) over the matched sample only: the repositories whose observed span
// covers both days, as matched-days.mjs selects them. The 24 hourly counts of each day are reconciled to matched-days.mjs
// for that day. Merges from a repository outside the matched sample are missing evidence: counted as unmeasured, never
// credited to an hour, kept out of the denominator. With no repository covering both days, the result is unavailable and
// every hour is uncovered (null), not zero. It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/release-hours.mjs [--json] <input.json>
//   example input: { "release": "2026-12-02T00:00:00Z", "repositories": [ ...as compare-windows.mjs... ] }
// Output holds counts and UTC hour boundaries only: no names, titles, paths or identities. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows, parseInput, roundCounts } from "./compare-windows.mjs";
import { matchedDays } from "./matched-days.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: release-hours.mjs [--json] <input.json>";
const DAYS = ["before", "after"];
const HOURS = 24;
const HOUR_MS = 3600000;

const iso = (ms) => new Date(ms).toISOString();

/** matched-days.mjs' selection: the repository, on its own, has complete coverage in both windows. */
const coversBoth = (days, raw) => compareWindows({ ...days, repositories: [raw] }).difference.complete;

/** The 24 half-open hours of window w. */
const hoursOf = (w) => Array.from({ length: HOURS }, (_, h) => ({ start: w.start + h * HOUR_MS, end: w.start + (h + 1) * HOUR_MS }));

function measureDay(matched, unmatched, w, source, available) {
  const hourly = available ? hoursOf(w).map((hour) => roundCounts(matched, hour).length) : hoursOf(w).map(() => null);
  const merges = available ? hourly.reduce((sum, n) => sum + n, 0) : null;
  return {
    start: iso(w.start),
    end: iso(w.end),
    merges,
    hourly,
    // The hourly counts must add up to matched-days.mjs' count for the same day.
    reconciled: available ? merges === source.merges : null,
    unmeasured: { merges: roundCounts(unmatched, w).length },
  };
}

/** The hourly merge counts for each release day over the matched sample, and the change per hour. Throws the helpers' input errors. */
export function releaseHours(input) {
  const days = releaseWindows(input);
  const { windows, repos } = parseInput(days);
  const matched = [];
  const unmatched = [];
  days.repositories.forEach((raw, i) => (coversBoth(days, raw) ? matched : unmatched).push(repos[i]));
  const source = matchedDays(days).matched;
  const available = matched.length > 0;
  const result = {
    available,
    repositories: { matched: matched.length, of: repos.length },
    unmeasured: { repositories: unmatched.length },
  };
  for (const day of DAYS) result[day] = measureDay(matched, unmatched, windows[day], source[day], available);
  result.hours = Array.from({ length: HOURS }, (_, hour) => {
    const before = result.before.hourly[hour];
    const after = result.after.hourly[hour];
    return { hour, before, after, difference: available ? after - before : null };
  });
  // The hours that account for the change, largest first; ties keep hour order.
  result.changes = result.hours.filter((h) => h.difference !== null && h.difference !== 0)
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference) || a.hour - b.hour);
  return result;
}

const count = (n) => (n === null ? "uncovered" : String(n));
const signed = (n) => `${n > 0 ? "+" : ""}${n}`;

/** Plain-text report: counts and UTC hour boundaries only. */
export function formatHours(result) {
  const lines = [];
  if (!result.available) {
    lines.push(`unavailable: no repository covers both days (0 of ${result.repositories.of}); every hour is uncovered, not zero`);
  } else {
    lines.push(`matched sample: ${result.repositories.matched} of ${result.repositories.of} repositories cover both days`);
    for (const name of DAYS) {
      const d = result[name];
      lines.push(`${name} (${d.start} to ${d.end}): merges ${d.merges}, ${d.reconciled ? "reconciled to" : "DOES NOT reconcile to"} matched-days`);
    }
    lines.push("hour (offset from each day's start, UTC): before -> after (change)");
    for (const h of result.hours) lines.push(`  +${String(h.hour).padStart(2, "0")}h: ${count(h.before)} -> ${count(h.after)} (${signed(h.difference)})`);
    lines.push(result.changes.length === 0
      ? "change by hour: none"
      : `change by hour: ${result.changes.map((h) => `+${String(h.hour).padStart(2, "0")}h ${signed(h.difference)}`).join(", ")}`);
  }
  if (result.unmeasured.repositories > 0) {
    lines.push(`missing evidence: ${result.unmeasured.repositories} repositories not observed for both days, not counted (merges before ${result.before.unmeasured.merges}, after ${result.after.unmeasured.merges})`);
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
    const result = releaseHours(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatHours(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`release-hours: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
