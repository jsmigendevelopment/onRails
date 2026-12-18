#!/usr/bin/env node
// #2512 (for #2482): compares two measured 24-hour UTC windows, before and after a rule change, from supplied
// per-repository pull request observations. It only reads its input file: no network, no logs, no other files.
//   node scripts/lean/compare-windows.mjs [--json] <input.json>
// Input:
//   { "windows": { "before": { "start": "<ISO UTC>", "end": "<ISO UTC>" }, "after": { ... } },
//     "repositories": [ { "name": "<repo>", "observed": { "start": "...", "end": "..." },
//                         "records": [ { "kind": "merged", "number": 12, "at": "..." },
//                                      { "kind": "fix-round", "number": 12, "round": "<id>", "status": "completed", "at": "..." } ] } ] }
// A window is [start, end): a merge exactly at the end belongs to the next window. "after" must start at or after
// "before" ends (#2640): overlapping or reversed windows are refused, so no merge counts on both sides. A pull request is counted once per
// repository and number, at its earliest merge. Its fix rounds are its distinct completed rounds, wherever they ran.
// Records marked "replayed": true and launch refusals ("refused": true, or status "refused") count for nothing.
// A repository whose observed span doesn't cover a window is reported as missing coverage, by count only.
// A repository name supplied twice is refused (#2540): its merges and fix rounds would otherwise count twice.
// Output holds counts and rates only: no names, titles, paths or identities. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: compare-windows.mjs [--json] <input.json>";
const HOURS = 24;
const WINDOW_MS = HOURS * 3600000;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const NAMES = ["before", "after"];

export class InputError extends Error {}

/** Milliseconds of an ISO UTC instant ending in Z; throws InputError otherwise. */
function instant(value, where) {
  const ms = typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) throw new InputError(`${where}: expected an ISO UTC time ending in Z`);
  return ms;
}

function span(value, where) {
  if (!value || typeof value !== "object") throw new InputError(`${where}: expected { start, end }`);
  return { start: instant(value.start, `${where}.start`), end: instant(value.end, `${where}.end`) };
}

function windowOf(input, name) {
  const w = span(input?.windows?.[name], `windows.${name}`);
  if (w.end - w.start !== WINDOW_MS) throw new InputError(`windows.${name}: must span exactly ${HOURS} hours`);
  return w;
}

const skipped = (r) => r.replayed === true || r.refused === true || r.status === "refused";

function record(r, where) {
  if (!r || typeof r !== "object") throw new InputError(`${where}: expected an object`);
  if (r.kind !== "merged" && r.kind !== "fix-round") throw new InputError(`${where}.kind: expected merged or fix-round`);
  if (!Number.isInteger(r.number) || r.number < 1) throw new InputError(`${where}.number: expected a positive integer`);
  const at = instant(r.at, `${where}.at`);
  if (r.kind === "fix-round" && (typeof r.round !== "string" || r.round === "")) throw new InputError(`${where}.round: expected an id`);
  return { ...r, at };
}

/** Per repository: earliest merge time per number, distinct completed round ids per number, observed span or null. */
function repository(repo, i) {
  const where = `repositories[${i}]`;
  if (!repo || typeof repo !== "object" || !Array.isArray(repo.records)) throw new InputError(`${where}: expected { records: [] }`);
  const observed = repo.observed === undefined ? null : span(repo.observed, `${where}.observed`);
  const merges = new Map();
  const rounds = new Map();
  repo.records.forEach((raw, j) => {
    const r = record(raw, `${where}.records[${j}]`);
    if (skipped(r)) return;
    if (r.kind === "merged") merges.set(r.number, Math.min(merges.get(r.number) ?? Infinity, r.at));
    else if (r.status === "completed") rounds.set(r.number, (rounds.get(r.number) ?? new Set()).add(r.round));
  });
  return { observed, merges, rounds };
}

const covers = (observed, w) => observed !== null && observed.start <= w.start && observed.end >= w.end;
const round3 = (n) => Math.round(n * 1000) / 1000;

/** The completed fix-round count of each PR merged in window w, one entry per repository and number (#2670). */
export function roundCounts(repos, w) {
  const counts = [];
  for (const repo of repos) {
    for (const [number, at] of repo.merges) {
      if (at >= w.start && at < w.end) counts.push(repo.rounds.get(number)?.size ?? 0);
    }
  }
  return counts;
}

function measure(repos, w) {
  const counts = roundCounts(repos, w);
  const merges = counts.length;
  const fixRounds = counts.reduce((sum, n) => sum + n, 0);
  const missing = repos.filter((repo) => !covers(repo.observed, w)).length;
  return {
    merges,
    fixRounds,
    mergesPerHour: round3(merges / HOURS),
    fixRoundsPerMergedPr: merges === 0 ? null : round3(fixRounds / merges),
    coverage: { repositories: repos.length, missing, complete: repos.length > 0 && missing === 0 },
  };
}

const diff = (a, b) => (a === null || b === null ? null : round3(b - a));

/** #2540: a repository supplied twice would count each merge and fix round twice, so it is refused by index, never by name. */
function refuseRepeatedNames(rows) {
  const first = new Map();
  rows.forEach((row, i) => {
    if (typeof row?.name !== "string") return;
    if (first.has(row.name)) throw new InputError(`repositories[${i}].name: repeats repositories[${first.get(row.name)}]; supply each repository once`);
    first.set(row.name, i);
  });
}

/** #2640: overlapping windows would count a merge in the overlap on both sides of the change, so "after" starts at or after "before" ends. */
function refuseOverlap(windows) {
  if (windows.after.start < windows.before.end) {
    throw new InputError("windows.after.start: must be at or after windows.before.end; the windows overlap or are out of order");
  }
}

/** The validated windows and per-repository counters for a parsed input object. Throws InputError on bad input. */
export function parseInput(input) {
  const windows = Object.fromEntries(NAMES.map((n) => [n, windowOf(input, n)]));
  refuseOverlap(windows);
  if (!Array.isArray(input.repositories)) throw new InputError("repositories: expected an array");
  refuseRepeatedNames(input.repositories);
  return { windows, repos: input.repositories.map(repository) };
}

/** The comparison for a parsed input object. Throws InputError on bad input. */
export function compareWindows(input) {
  const { windows, repos } = parseInput(input);
  const before = measure(repos, windows.before);
  const after = measure(repos, windows.after);
  return {
    before,
    after,
    difference: {
      merges: after.merges - before.merges,
      mergesPerHour: diff(before.mergesPerHour, after.mergesPerHour),
      fixRoundsPerMergedPr: diff(before.fixRoundsPerMergedPr, after.fixRoundsPerMergedPr),
      complete: before.coverage.complete && after.coverage.complete,
    },
  };
}

const rate = (n) => (n === null ? "undefined (no merged PRs)" : String(n));
const signed = (n) => (n === null ? "undefined (a window has no merged PRs)" : `${n > 0 ? "+" : ""}${n}`);

function coverageLine(c) {
  if (c.repositories === 0) return "coverage: missing (no repositories supplied)";
  return c.missing === 0 ? `coverage: complete (${c.repositories} repositories)` : `coverage: missing for ${c.missing} of ${c.repositories} repositories`;
}

/** Plain-text report: counts and rates only. */
export function format(result) {
  const lines = [];
  for (const name of NAMES) {
    const w = result[name];
    lines.push(`${name}: merges ${w.merges}, merges/hour ${w.mergesPerHour}, fix rounds ${w.fixRounds}, fix rounds/merged PR ${rate(w.fixRoundsPerMergedPr)}`);
    lines.push(`  ${coverageLine(w.coverage)}`);
  }
  const d = result.difference;
  lines.push(`difference (after - before): merges ${signed(d.merges)}, merges/hour ${signed(d.mergesPerHour)}, fix rounds/merged PR ${signed(d.fixRoundsPerMergedPr)}`);
  if (!d.complete) lines.push("  incomplete: coverage is missing in at least one window, so the difference is not a full measurement");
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
    const result = compareWindows(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`compare-windows: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
