#!/usr/bin/env node
// #3059 slice 5 (for #2482): how much of each release day's matched merges went straight to the stable branch. The
// release sets the days as release-days.mjs does: [release - 24h, release) and [release, release + 24h). The matched
// merges are matched-days.mjs's: only repositories whose observed span covers both days. Each matched merge is split by
// the base ref saved on its "merged" record ("baseRef", the REST pull's base.ref). A pull request counts once, at its
// earliest merge (compare-windows.mjs's rule), under that merge record's saved ref. A merge with no saved ref is grouped
// as missing: never guessed from the branch name, the title or a later promotion, and kept out of the stable share's
// denominator. A merge into the stable branch ("main") is a base ref, not proof of a deployment; nothing here infers one.
// It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/release-branches.mjs [--json] <input.json>
//   example input: { "release": "2026-12-02T00:00:00Z", "repositories": [ { "name": "r", "observed": { ... },
//     "records": [ { "kind": "merged", "number": 7, "at": "2026-12-02T01:00:00Z", "baseRef": "aimain" }, ... ] } ] }
//   (otherwise as compare-windows.mjs). Two merges into aimain and one promotion into main on the day from the release
//   print "after: matched merges 3: aimain 2, main 1; missing base ref 0; into stable (main) 1 of 3 recorded".
// A day is unavailable, and left out of the measured days, when no repository covers both days or none of its matched
// merges has a saved base ref: there is no split to report, which is not a split of zero. Output holds base refs and
// counts only: no repository names, numbers, titles or paths. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { matchedDays } from "./matched-days.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: release-branches.mjs [--json] <input.json>";
const DAYS = ["before", "after"];
const STABLE = "main";
// A git branch name as saved from the REST pull's base.ref; anything else is refused, so free text never reaches output.
const REF = /^(?!.*\.\.)(?!\/)(?!.*\/$)[A-Za-z0-9._/-]{1,100}$/;

class InputError extends Error {}

const round3 = (n) => Math.round(n * 1000) / 1000;
// compare-windows.mjs's rule: replayed records and launch refusals count for nothing.
const skipped = (r) => r.replayed === true || r.refused === true || r.status === "refused";

/** Per pull request number: the earliest counted merge's time and saved base ref (null when absent). */
function earliestMerges(repo, i) {
  const earliest = new Map();
  repo.records.forEach((r, j) => {
    if (r.kind !== "merged" || skipped(r)) return;
    if (r.baseRef !== undefined && (typeof r.baseRef !== "string" || !REF.test(r.baseRef))) {
      throw new InputError(`repositories[${i}].records[${j}].baseRef: expected a saved branch name`);
    }
    const at = Date.parse(r.at);
    const seen = earliest.get(r.number);
    if (seen === undefined || at < seen.at) earliest.set(r.number, { at, ref: r.baseRef ?? null });
  });
  return earliest;
}

function splitDay(repos, w) {
  const refs = new Map();
  let missing = 0;
  for (const merges of repos) {
    for (const { at, ref } of merges.values()) {
      if (at < w.start || at >= w.end) continue;
      if (ref === null) missing += 1;
      else refs.set(ref, (refs.get(ref) ?? 0) + 1);
    }
  }
  const byBaseRef = Object.fromEntries([...refs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return { byBaseRef, missing };
}

/**
 * Per release day: matched merges, their split by saved base ref, merges with no saved ref, merges into the stable
 * branch over merges with a saved ref, merges outside the match, and whether the split adds up to the matched count.
 * Throws the helpers' input errors.
 */
export function releaseBranches(input) {
  const days = releaseWindows(input);
  const { full, matched } = matchedDays(days); // validates every record and span first
  const windows = Object.fromEntries(DAYS.map((d) => [d, { start: Date.parse(days.windows[d].start), end: Date.parse(days.windows[d].end) }]));
  const kept = [];
  days.repositories.forEach((repo, i) => {
    const merges = earliestMerges(repo, i);
    if (matchedDays({ ...days, repositories: [repo] }).matched.repositories === 1) kept.push(merges);
  });
  const result = { stable: STABLE, repositories: { matched: matched.repositories, of: matched.of } };
  for (const d of DAYS) {
    const merges = matched.repositories === 0 ? 0 : matched[d].merges;
    const outsideMatch = full[d].merges - merges;
    if (matched.repositories === 0) {
      result[d] = { available: false, reason: "no repository covers both days", merges, outsideMatch };
      continue;
    }
    const { byBaseRef, missing } = splitDay(kept, windows[d]);
    const recorded = Object.values(byBaseRef).reduce((a, n) => a + n, 0);
    const base = { merges, byBaseRef, missingBaseRef: missing, outsideMatch, reconciles: recorded + missing === merges };
    if (recorded === 0) {
      const reason = merges === 0 ? "no matched merges on this day" : "no matched merge has a saved base ref";
      result[d] = { available: false, reason, ...base };
    } else {
      const into = byBaseRef[STABLE] ?? 0;
      result[d] = { available: true, ...base, intoStable: { merges: into, of: recorded, share: round3(into / recorded) } };
    }
  }
  result.measured = { days: DAYS.filter((d) => result[d].available).length, of: DAYS.length };
  return result;
}

function dayLine(name, d) {
  const outside = `merges outside the match ${d.outsideMatch}`;
  if (d.byBaseRef === undefined) return `${name}: unavailable (${d.reason}); ${outside}`;
  const split = Object.entries(d.byBaseRef).map(([ref, n]) => `${ref} ${n}`).join(", ") || "none recorded";
  const head = `matched merges ${d.merges}: ${split}; missing base ref ${d.missingBaseRef}`;
  if (!d.available) return `${name}: unavailable (${d.reason}); ${head}; ${outside}`;
  return `${name}: ${head}; into stable (${STABLE}) ${d.intoStable.merges} of ${d.intoStable.of} recorded; ${outside}`;
}

/** Plain-text report: base refs and counts only. */
export function formatBranches(result) {
  const r = result.repositories;
  const lines = [`matched: ${r.matched} of ${r.of} repositories cover both release days`];
  for (const d of DAYS) lines.push(`  ${dayLine(d, result[d])}`);
  lines.push(`measured days: ${result.measured.days} of ${result.measured.of}`);
  const reconciles = DAYS.every((d) => result[d].reconciles !== false);
  lines.push(reconciles ? "base ref counts reconcile with the matched report" : "base ref counts do NOT reconcile with the matched report");
  lines.push("a base ref is where a pull request merged, not a deployment");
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
    const result = releaseBranches(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatBranches(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`release-branches: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
