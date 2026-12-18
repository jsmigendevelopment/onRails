#!/usr/bin/env node
// #2574 (for #2481, #2482): compares observed rule compliance before and after a rule change, from two saved
// usage.mjs reports. It only reads the two files it is given: no network, no logs, no other files.
//   node scripts/lean/compliance-window.mjs [--json] <before-report.md> <after-report.md>
// Each file holds a usage section as `node scripts/lean/usage.mjs` writes it (docs/lean-core.md or --stdout output).
// Rules match by name. Compliance is held / (held + broke). Unknown observations never enter the rate: they are shown
// beside it. A window with no held or broken observations for a rule is unmeasured, never 0% or 100%.
// Output holds rule names, counts and rates only. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { END, RULES, START } from "./usage.mjs";

const USAGE = "usage: compliance-window.mjs [--json] <before-report.md> <after-report.md>";
const NAMES = ["before", "after"];
const ROW = /^\|\s*([^|]+?)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|$/;

class InputError extends Error {}

/** The rule counts of one saved usage report, as a Map of name to { held, broke, unknown }. Throws InputError. */
export function parseRules(report, where = "report") {
  const a = report.indexOf(START);
  const b = report.indexOf(END);
  if (a === -1 || b < a) throw new InputError(`${where}: no usage section (run scripts/lean/usage.mjs first)`);
  const lines = report.slice(a, b).split(/\r?\n/);
  const heading = lines.findIndex((l) => l.trim() === "### Rules");
  if (heading === -1) throw new InputError(`${where}: the usage section has no Rules table`);
  const rules = new Map();
  for (const line of lines.slice(heading + 1)) {
    const m = ROW.exec(line.trim());
    if (!m) continue;
    if (rules.has(m[1])) throw new InputError(`${where}: rule ${m[1]} is listed twice`);
    rules.set(m[1], { held: Number(m[2]), broke: Number(m[3]), unknown: Number(m[4]) });
  }
  if (rules.size === 0) throw new InputError(`${where}: the Rules table has no rows`);
  return rules;
}

const round4 = (n) => Math.round(n * 10000) / 10000;

/** One window's counts for a rule, with its compliance rate, or null when no outcome was observed. */
function windowOf(counts) {
  const c = counts ?? { held: 0, broke: 0, unknown: 0 };
  const observed = c.held + c.broke;
  return { ...c, present: counts !== undefined, compliance: observed === 0 ? null : round4(c.held / observed) };
}

/** Rule names in report order: usage.mjs's own order first, then any others as they appear. */
function ruleOrder(before, after) {
  const seen = new Set([...before.keys(), ...after.keys()]);
  return [...RULES.filter((r) => seen.has(r)), ...[...seen].filter((r) => !RULES.includes(r))];
}

/** The comparison for two report texts. Throws InputError on bad input. */
export function compareCompliance(beforeReport, afterReport) {
  const before = parseRules(beforeReport, "before");
  const after = parseRules(afterReport, "after");
  return ruleOrder(before, after).map((rule) => {
    const b = windowOf(before.get(rule));
    const a = windowOf(after.get(rule));
    const change = b.compliance === null || a.compliance === null ? null : round4(a.compliance - b.compliance);
    return { rule, before: b, after: a, change };
  });
}

const pct = (r) => `${Math.round(r * 1000) / 10}%`;

function windowText(w) {
  if (!w.present) return "not in report";
  const rate = w.compliance === null ? "unmeasured" : pct(w.compliance);
  return `${rate} (held ${w.held}, broke ${w.broke}), unknown ${w.unknown}`;
}

function changeText(row) {
  if (row.change === null) return "no comparison: a window is unmeasured";
  const from = `${pct(row.before.compliance)} to ${pct(row.after.compliance)}`;
  return row.change > 0 ? `rose from ${from}` : row.change < 0 ? `fell from ${from}` : `unchanged at ${pct(row.after.compliance)}`;
}

/** Plain-text report: rule names, counts and rates only. */
export function format(rows) {
  const lines = [];
  for (const row of rows) {
    lines.push(`${row.rule}: ${changeText(row)}`);
    for (const name of NAMES) lines.push(`  ${name}: ${windowText(row[name])}`);
  }
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 2 || files.some((f) => f.startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const rows = compareCompliance(...files.map((f) => readFileSync(f, "utf8")));
    process.stdout.write(json ? `${JSON.stringify(rows, null, 2)}\n` : format(rows));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && error?.code !== "ENOENT") throw error;
    // The reason names a window and a rule at most, never other text from the files.
    process.stderr.write(`compliance-window: ${error.code === "ENOENT" ? "input file not found" : error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
