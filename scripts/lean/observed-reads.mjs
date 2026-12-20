#!/usr/bin/env node
// #3092 slice 1 (M1): verified read coverage for the workers that actually read issues ("Who to trust on GitHub": read
// issues through trust.mjs). Each supplied run is one saved worker log with explicit role metadata. Only runs whose role
// is "builder" are in the sample: reviewer and every other role are excluded, never counted as builder runs. Each log is
// counted by worker-reads.mjs's runReads, read-only and unchanged, and the run is then verified (only trust.mjs
// lookups), unverified (at least one direct issue read) or no-lookup (no issue lookup at all). Coverage is verified of
// the builder runs with lookups: a run that read no issue is shown beside it, outside that denominator.
// Missing evidence never passes: a run with no role, no log path or an unreadable log is unavailable and stays out of
// every count but its own. With no builder run that has lookups, coverage is unavailable: zero of zero is not a pass.
// It reads only its input file and the logs it names: no network, no gate, no label or merge rule follows from it.
//   node scripts/lean/observed-reads.mjs [--json] <input.json>
// Input: { "runs": [ { "role": "builder", "log": "<path, relative to the input file>" } ] }
// Output holds counts and run positions only: no commands, paths or bodies. Exit 0: report printed. Exit 2: bad input.
//
// Worked example. runs.json, next to four saved logs:
//   { "runs": [
//     { "role": "builder", "log": "a.jsonl" },    // trust.mjs --issue 41            -> verified
//     { "role": "builder", "log": "b.jsonl" },    // gh api repos/o/r/issues/41      -> unverified
//     { "role": "builder", "log": "c.jsonl" },    // a label write only              -> no-lookup
//     { "role": "reviewer", "log": "d.jsonl" } ] } // trust.mjs --pr 7, gh issue view -> excluded
//   $ node scripts/lean/observed-reads.mjs runs.json          (exit 0)
//   runs 4, builder 3, other roles excluded 1, unavailable 0
//   builder coverage: 1 verified of 2 with lookups (1 unverified), 1 without lookups
//   Source measure, the same three builder logs: node scripts/lean/worker-reads.mjs --after builders/   (exit 0)
//   after: 3 runs, 1 unverified of 2 lookups
import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runReads } from "./worker-reads.mjs";

const USAGE = "usage: observed-reads.mjs [--json] <input.json>";
const BUILDER = "builder";
const KINDS = ["verified", "unverified", "noLookup"];

class InputError extends Error {}

const absent = (v) => v === undefined || v === null;

/** One run entry checked: its role and log path, or null where the record doesn't hold them. */
function readRun(run, where) {
  if (!run || typeof run !== "object" || Array.isArray(run)) throw new InputError(`${where}: expected an object`);
  if (!absent(run.role) && typeof run.role !== "string") throw new InputError(`${where}.role: expected a string or null`);
  if (!absent(run.log) && typeof run.log !== "string") throw new InputError(`${where}.log: expected a path or null`);
  return { role: absent(run.role) || !run.role.trim() ? null : run.role.trim(), log: absent(run.log) || !run.log ? null : run.log };
}

/** The saved log's text, or null when it can't be read (missing, a folder, unreadable). */
function logText(path) {
  try {
    if (!statSync(path).isFile()) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** The kind of one builder run, from runReads' counts for its log. */
export function runKind(reads) {
  if (!reads.lookups) return "noLookup";
  return reads.unverified ? "unverified" : "verified";
}

/**
 * The report for a parsed input object. `base` is the folder log paths resolve against (the input file's folder).
 * Throws InputError on bad input.
 */
export function observeReads(input, base = process.cwd()) {
  if (!input || typeof input !== "object" || !Array.isArray(input.runs)) throw new InputError('input: expected { "runs": [] }');
  const runs = input.runs.map((r, i) => readRun(r, `input.runs[${i}]`));
  const counts = { runs: runs.length, builder: 0, excluded: 0, unavailable: 0, ...Object.fromEntries(KINDS.map((k) => [k, 0])) };
  const positions = { excluded: [], unavailable: [], ...Object.fromEntries(KINDS.map((k) => [k, []])) };
  const lookups = { lookups: 0, verified: 0, unverified: 0 };
  runs.forEach((run, i) => {
    let bucket;
    if (run.role === null) bucket = "unavailable";
    else if (run.role !== BUILDER) bucket = "excluded";
    else {
      const text = run.log === null ? null : logText(resolve(base, run.log));
      if (text === null) bucket = "unavailable";
      else {
        const reads = runReads(text);
        for (const k of Object.keys(lookups)) lookups[k] += reads[k];
        bucket = runKind(reads);
        counts.builder += 1;
      }
    }
    counts[bucket] += 1;
    positions[bucket].push(i);
  });
  const withLookups = counts.verified + counts.unverified;
  const coverage = withLookups ? { available: true, verified: counts.verified, of: withLookups } : { available: false };
  return { counts: { ...counts, withLookups }, coverage, lookups, runs: positions };
}

/** Plain-text report: counts and run positions only. */
export function format(result) {
  const c = result.counts;
  const lines = [`runs ${c.runs}, builder ${c.builder}, other roles excluded ${c.excluded}, unavailable ${c.unavailable}`];
  if (result.coverage.available) {
    lines.push(`builder coverage: ${c.verified} verified of ${c.withLookups} with lookups (${c.unverified} unverified), ${c.noLookup} without lookups`);
  } else {
    lines.push(`builder coverage: unavailable (no builder run with lookups observed), ${c.noLookup} without lookups`);
  }
  if (c.unavailable) lines.push(`unavailable (missing evidence): runs[${result.runs.unavailable.join(", ")}]`);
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
    const file = resolve(files[0]);
    const result = observeReads(JSON.parse(readFileSync(file, "utf8")), dirname(file));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`observed-reads: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
