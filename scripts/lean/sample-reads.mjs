#!/usr/bin/env node
// #3102 slice 1 (M1): pools verified issue lookups ("Who to trust on GitHub": read issues through trust.mjs) across
// worker batches. Each file is one batch: its saved worker-reads.mjs --json report, read with its defaults unchanged.
// It reads only the files it is given.
//   node scripts/lean/worker-reads.mjs --json --after runs-a/ > a.json      (once per batch)
//   node scripts/lean/sample-reads.mjs [--json] a.json b.json c.json
// Per window, the measured batches' runs and lookups are summed, and the pooled fraction is verified of lookups. A
// batch whose window is unmeasured (no log path was given) contributes no runs and no lookups there, and is counted as
// unmeasured. A window with no lookups at all has no fraction: zero of zero is not compliance.
// Output holds the reader and rule names and aggregates only: no runs, commands, paths, file names or project names.
// Exit 0: at least one lookup observed. Exit 1: no lookup in any batch. Exit 2: bad arguments or input.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** A usage or input problem: exit 2, never counted. */
export class InputError extends Error {}

const USAGE = "usage: sample-reads.mjs [--json] <worker-reads --json report>...";
const READER = "worker-reads";
const RULE = "Who to trust on GitHub";
const WINDOWS = ["before", "after"];
const COUNTS = ["lookups", "verified", "unverified"];

const count = (n) => Number.isInteger(n) && n >= 0;

/** Checks one { lookups, verified, unverified } count set. */
function counts(c, where) {
  if (!c || typeof c !== "object") throw new InputError(`${where}: expected lookup counts`);
  for (const k of COUNTS) if (!count(c[k])) throw new InputError(`${where}.${k}: expected a count`);
  if (c.lookups !== c.verified + c.unverified) throw new InputError(`${where}.lookups: expected verified + unverified`);
}

/** One batch's worker-reads report, checked: each window is unmeasured or has runs whose sums match its total. */
function batchReport(data, i) {
  const where = `batches[${i}]`;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new InputError(`${where}: expected an object`);
  if (!WINDOWS.some((n) => n in data)) throw new InputError(`${where}: expected a worker-reads report ({ before, after })`);
  for (const name of WINDOWS) {
    const w = data[name];
    if (w === undefined) continue;
    if (!w || typeof w !== "object" || typeof w.unmeasured !== "boolean") {
      throw new InputError(`${where}.${name}: expected a worker-reads window ({ unmeasured, ... })`);
    }
    if (w.unmeasured) continue;
    if (!Array.isArray(w.runs)) throw new InputError(`${where}.${name}.runs: expected a list`);
    w.runs.forEach((r, j) => counts(r, `${where}.${name}.runs[${j}]`));
    counts(w.total, `${where}.${name}.total`);
    for (const k of COUNTS) {
      if (w.runs.reduce((s, r) => s + r[k], 0) !== w.total[k]) throw new InputError(`${where}.${name}.total.${k}: expected the runs' sum`);
    }
  }
  return data;
}

/** Pooled per-window lookups over worker batches. */
export function sampleReads(batches) {
  if (!Array.isArray(batches) || !batches.length) throw new InputError(USAGE);
  const reports = batches.map(batchReport);
  const windows = Object.fromEntries(WINDOWS.map((name) => {
    const measured = reports.map((r) => r[name]).filter((w) => w && !w.unmeasured);
    const batchesOf = { measured: measured.length, unmeasured: reports.length - measured.length };
    if (!measured.length) return [name, { measured: false, batches: batchesOf }];
    const runs = measured.reduce((s, w) => s + w.runs.length, 0);
    const sums = Object.fromEntries(COUNTS.map((k) => [k, measured.reduce((s, w) => s + w.total[k], 0)]));
    const fraction = sums.lookups ? `${sums.verified} of ${sums.lookups}` : null;
    return [name, { measured: true, batches: batchesOf, runs, ...sums, fraction }];
  }));
  return { reader: READER, rule: RULE, batches: reports.length, windows };
}

function render(result) {
  const rows = Object.entries(result.windows).map(([name, w]) => (w.measured
    ? `| ${name} | ${w.batches.measured} of ${result.batches} | ${w.runs} | ${w.fraction ?? "no lookups"} | ${w.unverified} |`
    : `| ${name} | 0 of ${result.batches} (unmeasured) | - | - | - |`));
  return [`${result.rule} (${result.reader}), ${result.batches} batch(es)`, "",
    "| Window | Batches measured | Runs | Verified of lookups | Unverified |",
    "|---|---|---|---|---|", ...rows].join("\n");
}

function main(argv) {
  const json = argv.includes("--json"), files = argv.filter((a) => a !== "--json");
  if (!files.length || files.some((f) => f.startsWith("--"))) throw new InputError(USAGE);
  const batches = files.map((f, i) => {
    try { return JSON.parse(readFileSync(f, "utf8")); } catch { throw new InputError(`batches[${i}]: can't read it as JSON`); }
  });
  const result = sampleReads(batches);
  process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : `${render(result)}\n`);
  if (!Object.values(result.windows).some((w) => w.lookups)) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e instanceof InputError ? e.message : `sample-reads: ${e.message}`}\n`);
    process.exitCode = 2;
  }
}
