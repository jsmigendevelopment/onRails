#!/usr/bin/env node
// #3010 slice 4 (for #2481, #2482): turns the release-days.mjs input into the matched-days.mjs input. It keeps the
// release's two adjacent half-open UTC days, [release - 24h, release) and [release, release + 24h), as release-days.mjs
// computes them (releaseWindows, reused, not copied), and passes every repository through unchanged: its observed span
// and every record exactly as supplied. matched-days.mjs then decides which repositories cover both days.
// Offline: it reads only the one file it is given; no network, no logs, no other files.
//   node scripts/lean/matched-input.mjs [--json] <release-input.json>
//   node scripts/lean/matched-input.mjs --json release.json > matched.json && node scripts/lean/matched-days.mjs matched.json
// Input: { "release": "<ISO UTC>", "repositories": [ ...as compare-windows.mjs... ] }, as release-days.mjs reads it. A
// "windows" field is refused: the release sets them.
// Missing evidence is named, never guessed: no release, no repositories (or an empty list), or a repository without
// an observed span or a records list. matched-days.mjs would quietly drop a repository with no span, so it is named
// here instead. An empty records list is a saved observation of no events; an absent one is not. Then no input is
// emitted and the exit is 1, so the output cannot be fed on as a full measurement.
// Output (--json): complete, exactly the matched-days.mjs input { "windows": { before, after }, "repositories": [...] };
// otherwise { "missing": [ { "field": "<path>", "reason": "..." } ], "complete": false }. Plain text: counts only.
// Worked example: release 2026-12-10T12:00Z; repository "a" observed 2026-12-09T00:00Z to 2026-12-12T00:00Z with
//   merges at 2026-12-10T11:59Z and 12:00Z, repository "b" observed from the release to 2026-12-12T00:00Z with one merge
//   at 13:00Z. The windows are 2026-12-09T12:00Z to 2026-12-10T12:00Z and 2026-12-10T12:00Z to 2026-12-11T12:00Z;
//   matched-days.mjs on the result keeps 1 of 2 repositories ("a"): merges 1 before and 1 after, 0.042 per hour each.
// Exit 0: complete. Exit 1: printed, but evidence is missing. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows } from "./compare-windows.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: matched-input.mjs [--json] <release-input.json>";

export class InputError extends Error {}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The evidence matched-days.mjs needs that this input lacks, by field path. Throws InputError on a bad shape. */
function missingEvidence(input) {
  const missing = [];
  if (input.release === undefined) missing.push({ field: "release", reason: "absent: the release timestamp was not supplied" });
  if (input.repositories === undefined) {
    missing.push({ field: "repositories", reason: "absent: no repository observations supplied" });
    return missing;
  }
  if (!Array.isArray(input.repositories)) throw new InputError("repositories: expected an array");
  if (input.repositories.length === 0) missing.push({ field: "repositories", reason: "empty: no repository observations supplied" });
  input.repositories.forEach((repo, i) => {
    if (!isObject(repo)) throw new InputError(`repositories[${i}]: expected an object`);
    if (repo.observed === undefined) missing.push({ field: `repositories[${i}].observed`, reason: "absent: the observation span was not supplied" });
    if (repo.records === undefined) missing.push({ field: `repositories[${i}].records`, reason: "absent: no saved records supplied" });
  });
  return missing;
}

/** The matched-days input for a parsed release-days input, or the missing evidence. Throws InputError on bad input. */
export function matchedInput(input) {
  if (!isObject(input)) throw new InputError("input: expected { release, repositories }");
  // releaseWindows refuses a supplied "windows" field before it looks at the release, so check that first.
  if (input.windows !== undefined) releaseWindows(input);
  const missing = missingEvidence(input);
  if (missing.length > 0) {
    // A release that is present still has to be a valid one.
    if (input.release !== undefined) releaseWindows(input);
    return { input: null, counts: counts(input), missing, complete: false };
  }
  const prepared = releaseWindows(input);
  // The comparator's own checks, run now so bad records are refused here with their field path, not later.
  compareWindows(prepared);
  return { input: prepared, counts: counts(input), missing, complete: true };
}

function counts(input) {
  const repos = Array.isArray(input.repositories) ? input.repositories : null;
  return {
    repositories: repos?.length ?? null,
    records: repos ? repos.reduce((sum, r) => sum + (Array.isArray(r?.records) ? r.records.length : 0), 0) : null,
  };
}

const count = (n) => (n === null ? "missing" : String(n));

/** Plain-text report: counts and field paths only, never names, numbers or times. */
export function format(r) {
  const lines = [
    "windows: the 24 hours before the release and the 24 hours from it (half-open, UTC)",
    `repositories: ${count(r.counts.repositories)}, records ${count(r.counts.records)}, each observed span and record as supplied`,
  ];
  if (r.complete) lines.push("evidence: complete (matched-days input ready; use --json to save it)");
  else {
    lines.push(`evidence: MISSING for ${r.missing.length} input(s); no matched-days input is emitted`);
    for (const m of r.missing) lines.push(`  missing ${m.field}: ${m.reason}`);
  }
  return `${lines.join("\n")}\n`;
}

// compare-windows.mjs and release-days.mjs raise their own InputError classes, so bad-input errors are recognised by class name.
const isInputError = (error) => error?.constructor?.name === "InputError" || error instanceof SyntaxError || error?.code === "ENOENT";

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const r = matchedInput(JSON.parse(readFileSync(files[0], "utf8")));
    const out = r.complete ? r.input : { missing: r.missing, complete: false };
    process.stdout.write(json ? `${JSON.stringify(out, null, 2)}\n` : format(r));
    return r.complete ? 0 : 1;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`matched-input: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
