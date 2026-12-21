#!/usr/bin/env node
// #2970 slice 1 (for #2482): which root instruction sections grew or shrank. It compares two saved
// `section-bytes.mjs --json` reports, before and after a change, and matches rows by AGENTS.md heading per target, so
// reordering headings moves no bytes. The preamble and the import wrapper stay rows of their own. A heading that
// appears more than once keeps all its bytes: its rows are summed under one label, with the count shown. Saved is
// before minus after; per target the rows add up to the instruction change, which the command checks before it
// prints. It only reads the two files it is given: no network, no git, no logs, no writes.
//   node scripts/lean/section-savings.mjs [--json] <before.json> <after.json>
// Example (run from the repo root):
//   node scripts/lean/section-bytes.mjs --json > /tmp/before.json   # then make the change
//   node scripts/lean/section-bytes.mjs --json > /tmp/after.json
//   node scripts/lean/section-savings.mjs /tmp/before.json /tmp/after.json
// Input shape (section-bytes.mjs --json; other keys are ignored):
//   { "targets": [{ "target": "codex", "bytes": 90,
//       "rows": [{ "part": "preamble", "label": "...", "bytes": 10 }, { "part": "section", "label": "## Rules", "bytes": 40 },
//                { "part": "wrapper", "label": "...", "bytes": 12 }] }, ...] }
// A realistic change: ## Rules cut by 15 bytes, ## Notes (two of them) removed, ## Links added, ## Code moved first:
//   Instruction bytes saved per section (before minus after; negative means it grew)
//
//   codex
//     before     after     saved  change     section
//         32         0       +32  removed    ## Notes (x2)
//         40        25       +15  shrank     ## Rules
//         10        10         0  unchanged  preamble
//         20        20         0  unchanged  ## Code
//          0        18       -18  added      ## Links
//        102        73       +29  total
// The no-change control (the same report on both sides) prints every row as unchanged and a total saving of 0.
// Output holds target names, AGENTS.md headings and UTF-8 byte counts only, never section text, file names or paths.
// Exit 0: a report. Exit 2: bad arguments or input (different targets, a malformed row, rows that don't add up to the
// target's bytes, or bytes that aren't whole numbers small enough to count exactly).
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: section-savings.mjs [--json] <before.json> <after.json>";
export const LABEL = "Instruction bytes saved per AGENTS.md section: before minus after, preamble and import wrapper apart.";

class InputError extends Error {}

const isBytes = (v) => Number.isSafeInteger(v) && v >= 0;
const KIT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// A heading row's label as section-bytes prints it. No control characters, bounded, so no stray text rides along.
const HEADING = /^## [^\u0000-\u001f\u007f]{1,160}$/;
// The preamble and wrapper print under fixed names, never section-bytes' own label (it names the wrapper's file).
const FIXED_LABEL = { preamble: "preamble", wrapper: "import wrapper" };

/** One target's rows grouped by label: Map(key -> { part, label, bytes, count }), plus the target's bytes. */
function readTarget(t, where) {
  if (typeof t?.target !== "string" || !KIT_NAME.test(t.target)) throw new InputError(`${where}.target: not a known target identifier`);
  if (!Array.isArray(t.rows)) throw new InputError(`${where}: expected "rows"`);
  const groups = new Map();
  let sum = 0;
  t.rows.forEach((r, i) => {
    const at = `${where}.rows[${i}]`;
    if (!isBytes(r?.bytes)) throw new InputError(`${at}.bytes: expected a whole number of bytes no larger than ${Number.MAX_SAFE_INTEGER}`);
    let label;
    if (r.part === "section") {
      if (typeof r.label !== "string" || !HEADING.test(r.label)) throw new InputError(`${at}.label: expected a "## " heading`);
      label = r.label;
    } else if (r.part in FIXED_LABEL) label = FIXED_LABEL[r.part];
    else throw new InputError(`${at}.part: expected preamble, section or wrapper`);
    const key = `${r.part}\u0000${label}`;
    const g = groups.get(key) ?? { part: r.part, label, bytes: 0, count: 0 };
    g.bytes += r.bytes;
    g.count += 1;
    groups.set(key, g);
    sum += r.bytes;
  });
  if (!isBytes(sum)) throw new InputError(`${where}: the sum of its rows is larger than ${Number.MAX_SAFE_INTEGER} bytes`);
  if (!isBytes(t.bytes)) throw new InputError(`${where}.bytes: expected a whole number of bytes`);
  if (t.bytes !== sum) throw new InputError(`${where}: total ${t.bytes} is not the sum of its rows (${sum})`);
  return { groups, bytes: sum };
}

/** A section-bytes report as Map(target -> readTarget result). Throws InputError on bad input. */
function readReport(report, side) {
  if (!Array.isArray(report?.targets)) throw new InputError(`${side}: expected section-bytes --json output with "targets"`);
  const targets = new Map();
  report.targets.forEach((t, i) => {
    const parsed = readTarget(t, `${side}.targets[${i}]`);
    if (targets.has(t.target)) throw new InputError(`${side}: target ${t.target} is listed twice`);
    targets.set(t.target, parsed);
  });
  return targets;
}

const changeOf = (was, now) => {
  if (!was) return "added";
  if (!now) return "removed";
  if (now.bytes < was.bytes) return "shrank";
  if (now.bytes > was.bytes) return "grew";
  return "unchanged";
};
const ORDER = { preamble: 0, section: 1, wrapper: 2 };

/** One target's signed savings per section. */
function compareTarget(target, a, b) {
  const keys = new Set([...a.groups.keys(), ...b.groups.keys()]);
  const rows = [...keys]
    .map((key) => {
      const was = a.groups.get(key);
      const now = b.groups.get(key);
      const { part, label } = was ?? now;
      const before = was?.bytes ?? 0;
      const after = now?.bytes ?? 0;
      return { part, label, change: changeOf(was, now), count: { before: was?.count ?? 0, after: now?.count ?? 0 }, before, after, saved: before - after };
    })
    .sort((x, y) => y.saved - x.saved || ORDER[x.part] - ORDER[y.part] || x.label.localeCompare(y.label));
  const saved = rows.reduce((total, r) => total + r.saved, 0);
  // Every row of a report lands in exactly one group, so this holds; refuse to print if it ever doesn't.
  if (saved !== a.bytes - b.bytes) throw new Error(`${target}: rows save ${saved} bytes but the instructions changed by ${a.bytes - b.bytes}`);
  return { target, rows, totals: { before: a.bytes, after: b.bytes, saved } };
}

/** Signed savings per section for two parsed section-bytes reports. Throws InputError on bad input. */
export function compare(before, after) {
  const a = readReport(before, "before");
  const b = readReport(after, "after");
  const names = [...a.keys()];
  if (names.length !== b.size || names.some((n) => !b.has(n))) {
    throw new InputError(`before has targets ${names.join(", ") || "none"} but after has ${[...b.keys()].join(", ") || "none"}`);
  }
  return { label: LABEL, targets: names.map((n) => compareTarget(n, a.get(n), b.get(n))) };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));
const shown = (r) => {
  const n = Math.max(r.count.before, r.count.after);
  return n > 1 ? `${r.label} (x${n})` : r.label;
};

/** The plain-text report: per target, each section's before, after, signed saving and kind of change, then the total. */
export function format(result) {
  const row = (before, after, saved, change, label) =>
    `${String(before).padStart(8)}  ${String(after).padStart(8)}  ${signed(saved).padStart(8)}  ${change.padEnd(10)} ${label}`.trimEnd();
  const lines = ["Instruction bytes saved per section (before minus after; negative means it grew)"];
  for (const t of result.targets) {
    lines.push("", t.target, `${"before".padStart(8)}  ${"after".padStart(8)}  ${"saved".padStart(8)}  ${"change".padEnd(10)} section`);
    for (const r of t.rows) lines.push(row(r.before, r.after, r.saved, r.change, shown(r)));
    lines.push(row(t.totals.before, t.totals.after, t.totals.saved, "total", ""));
  }
  return lines.join("\n") + "\n";
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 2 || files.some((f) => f.startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const [before, after] = files.map((f) => JSON.parse(readFileSync(f, "utf8")));
    const result = compare(before, after);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`section-savings: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
