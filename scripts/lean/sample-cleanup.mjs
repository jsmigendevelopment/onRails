#!/usr/bin/env node
// #3102 slice 2 (M1): combines cleanup observations (AGENTS.md rule 15, "Clean up what you start") from disjoint
// machines. Each file is one machine: either its saved orphan-counts.mjs --json report, or the orphan-counts input it
// was made from (then the reader runs on it with its defaults unchanged). It reads only the files it is given.
//   node scripts/lean/orphan-counts.mjs --json machine-a.json > a.json      (once per machine)
//   node scripts/lean/sample-cleanup.mjs [--json] a.json b.json c.json
// Per window, the measured machines' counts are summed: orphans (leftover processes), owned and unmatched stay separate,
// so an unmatched live record never inflates the orphan total. Machines are disjoint (no process is on two of them), so
// the sums double-count nothing. A machine whose report has no snapshot in a window (measured: false), or no such
// window at all, contributes no observations there and is counted as unmeasured; a window no machine measured stays
// unmeasured.
// Output holds the reader and rule names and aggregates only: no ids, commands, sessions, paths or file names.
// Exit 0: at least one window measured. Exit 1: nothing measured on any machine. Exit 2: bad arguments or input.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { InputError, orphanCounts } from "./orphan-counts.mjs";

export { InputError };

const USAGE = "usage: sample-cleanup.mjs [--json] <orphan-counts report or input.json>...";
const READER = "orphan-counts";
const RULE = "Clean up what you start";
const COUNTS = ["snapshots", "live", "orphans", "owned", "unmatched"];

const count = (n) => Number.isInteger(n) && n >= 0;

/** One machine's per-window report, checked. A raw orphan-counts input is read through the reader first. */
function machineReport(data, i) {
  const where = `machines[${i}]`;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new InputError(`${where}: expected an object`);
  const report = Array.isArray(data.snapshots) ? orphanCounts(data) : data;
  const names = Object.keys(report);
  if (!names.length) throw new InputError(`${where}: no windows (an empty report is not an observation)`);
  for (const name of names) {
    const w = report[name];
    if (!w || typeof w !== "object" || typeof w.measured !== "boolean") {
      throw new InputError(`${where}.${name}: expected an orphan-counts window ({ measured, ... })`);
    }
    if (!w.measured) continue;
    for (const k of COUNTS) if (!count(w[k])) throw new InputError(`${where}.${name}.${k}: expected a count`);
    if (w.snapshots < 1) throw new InputError(`${where}.${name}.snapshots: a measured window needs a snapshot`);
    if (w.live !== w.orphans + w.owned + w.unmatched) {
      throw new InputError(`${where}.${name}.live: expected orphans + owned + unmatched`);
    }
  }
  return report;
}

/** Combined per-window totals over disjoint machines. */
export function sampleCleanup(machines) {
  if (!Array.isArray(machines) || !machines.length) throw new InputError(USAGE);
  const reports = machines.map(machineReport);
  const names = [...new Set(reports.flatMap((r) => Object.keys(r)))];
  const windows = Object.fromEntries(names.map((name) => {
    const measured = reports.map((r) => r[name]).filter((w) => w?.measured);
    const machinesOf = { measured: measured.length, unmeasured: reports.length - measured.length };
    if (!measured.length) return [name, { measured: false, machines: machinesOf }];
    const sums = Object.fromEntries(COUNTS.map((k) => [k, measured.reduce((s, w) => s + w[k], 0)]));
    return [name, { measured: true, machines: machinesOf, ...sums }];
  }));
  return { reader: READER, rule: RULE, machines: reports.length, windows };
}

function render(result) {
  const rows = Object.entries(result.windows).map(([name, w]) => (w.measured
    ? `| ${name} | ${w.machines.measured} of ${result.machines} | ${w.snapshots} | ${w.live} | ${w.orphans} | ${w.owned} | ${w.unmatched} |`
    : `| ${name} | 0 of ${result.machines} (unmeasured) | - | - | - | - | - |`));
  return [`${result.rule} (${result.reader}), ${result.machines} machine(s)`, "",
    "| Window | Machines measured | Snapshots | Live | Orphans | Owned | Unmatched |",
    "|---|---|---|---|---|---|---|", ...rows].join("\n");
}

function main(argv) {
  const json = argv.includes("--json"), files = argv.filter((a) => a !== "--json");
  if (!files.length || files.some((f) => f.startsWith("--"))) throw new InputError(USAGE);
  const machines = files.map((f, i) => {
    try { return JSON.parse(readFileSync(f, "utf8")); } catch { throw new InputError(`machines[${i}]: can't read it as JSON`); }
  });
  const result = sampleCleanup(machines);
  process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : `${render(result)}\n`);
  if (!Object.values(result.windows).some((w) => w.measured)) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e instanceof InputError ? e.message : `sample-cleanup: ${e.message}`}\n`);
    process.exitCode = 2;
  }
}
