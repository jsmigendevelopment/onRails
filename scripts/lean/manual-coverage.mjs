#!/usr/bin/env node
// #2569: measures whether manual checks carry the test-by-hand-as-the-user report table (Input | Expected | Actual |
// Result), and keeps "did a run happen" apart from "did it pass". A report counts as a documented run only when its
// table has a row with all four cells filled in; a bare claim ("the page loaded") counts as no run, never as a pass or a
// fail. A documented run fails when any row's result says fail, passes when every row says pass, else it is unknown.
// It only reads the report files it is given: no network, no logs. Report text is data: nothing from it is run,
// followed or printed. The output holds counts only. A window given no reports is marked unmeasured.
//   node scripts/lean/manual-coverage.mjs [--json] [--before <report.md>]... [--after <report.md>]...
// Exit 0: report written. Exit 2: bad input.
// Example (run from the repo root):
//   printf '| Input | Expected | Actual | Result |\n|---|---|---|---|\n| 2 min | about 2 min | 0 min | fail |\n' > /tmp/table.md
//   echo 'Checked it by hand: the page loaded.' > /tmp/claim.md
//   node scripts/lean/manual-coverage.mjs --after /tmp/table.md --after /tmp/claim.md
//   # before: unmeasured / after: reports 2, documented runs 1 (pass 0, fail 1, unknown 0), no documented run 1
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: manual-coverage.mjs [--json] [--before <report.md>]... [--after <report.md>]...";
const WINDOWS = ["before", "after"];
const COLUMNS = ["input", "expected", "actual", "result"];

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isRow = (line) => line.trim().startsWith("|");
const isSeparator = (line) => isRow(line) && cells(line).every((c) => /^:?-{3,}:?$/.test(c));
const plain = (cell) => cell.replace(/[*_`]/g, "").trim().toLowerCase();

/** Rows of every report table in `text`, as { input, expected, actual, result } strings. */
function tableRows(text) {
  const lines = text.split(/\r?\n/);
  const rows = [];
  for (let i = 0; i + 1 < lines.length; i += 1) {
    if (!isRow(lines[i]) || !isSeparator(lines[i + 1])) continue;
    const header = cells(lines[i]).map(plain);
    const at = COLUMNS.map((c) => header.indexOf(c));
    if (at.includes(-1)) continue;
    for (i += 2; i < lines.length && isRow(lines[i]); i += 1) {
      const row = cells(lines[i]);
      rows.push(Object.fromEntries(COLUMNS.map((c, k) => [c, row[at[k]] ?? ""])));
    }
  }
  return rows;
}

const complete = (row) => COLUMNS.every((c) => row[c] !== "");

/** One row's outcome from its Result cell: pass, fail or unknown. */
function outcome(row) {
  const r = plain(row.result);
  if (/\bfail(ed|s)?\b/.test(r)) return "fail";
  if (/\bpass(ed|es)?\b/.test(r)) return "pass";
  return "unknown";
}

/** One report: { run: false } with no complete table row, else { run: true, result: pass | fail | unknown }. */
export function classifyReport(text) {
  const rows = tableRows(String(text)).filter(complete);
  if (rows.length === 0) return { run: false };
  const outcomes = rows.map(outcome);
  if (outcomes.includes("fail")) return { run: true, result: "fail" };
  return { run: true, result: outcomes.every((o) => o === "pass") ? "pass" : "unknown" };
}

/** Counts for one window's report texts, or { measured: false } when it has none. */
export function countWindow(texts) {
  if (texts.length === 0) return { measured: false };
  const counts = { measured: true, reports: texts.length, runs: 0, noRun: 0, pass: 0, fail: 0, unknown: 0 };
  for (const text of texts) {
    const r = classifyReport(text);
    if (!r.run) { counts.noRun += 1; continue; }
    counts.runs += 1;
    counts[r.result] += 1;
  }
  return counts;
}

/** The coverage report: { before, after } counts from { before: [texts], after: [texts] }. */
export function coverage(windows) {
  return Object.fromEntries(WINDOWS.map((w) => [w, countWindow(windows[w] ?? [])]));
}

/** Plain-text report: counts only. */
export function format(result) {
  return `${WINDOWS.map((w) => {
    const c = result[w];
    if (!c.measured) return `${w}: unmeasured`;
    return `${w}: reports ${c.reports}, documented runs ${c.runs} (pass ${c.pass}, fail ${c.fail}, unknown ${c.unknown}), no documented run ${c.noRun}`;
  }).join("\n")}\n`;
}

/** { json, files: { before: [], after: [] } } from argv, or null when it is malformed. */
function parseArgs(argv) {
  const files = { before: [], after: [] };
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--json") { json = true; continue; }
    const w = WINDOWS.find((name) => a === `--${name}`);
    const file = argv[i + 1];
    if (!w || file === undefined || file.startsWith("-")) return null;
    files[w].push(file);
    i += 1;
  }
  return { json, files };
}

function main(argv) {
  const args = parseArgs(argv);
  if (!args) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  let texts;
  try {
    texts = Object.fromEntries(WINDOWS.map((w) => [w, args.files[w].map((f) => readFileSync(f, "utf8"))]));
  } catch (error) {
    if (!["ENOENT", "EISDIR", "EACCES"].includes(error?.code)) throw error;
    // The reason names the kind of failure, never a path or the report's text.
    process.stderr.write(`manual-coverage: a report file could not be read (${error.code})\n`);
    return 2;
  }
  const result = coverage(texts);
  process.stdout.write(args.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
