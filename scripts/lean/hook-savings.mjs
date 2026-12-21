#!/usr/bin/env node
// #2970 slice 3 (for #2482): separates changes to the SessionStart hook's fixed text from changes to its docs/state.md
// excerpt. It compares two saved `hook-cost.mjs --json` reports, before and after a change, target by target, so a
// growing header can't hide behind a shrinking excerpt. hook-cost already counts every separator once, inside the
// fixed text; this command checks fixed + excerpt = total on both sides, so none is counted twice or lost. Saved is
// before minus after, for fixed, excerpt and total apart; per target fixed + excerpt savings equal the total saving.
// It only reads the two files it is given: no network, no git, no logs, no writes.
//   node scripts/lean/hook-savings.mjs [--json] <before.json> <after.json>
// Example (run from the repo root):
//   node scripts/lean/hook-cost.mjs --json > /tmp/before.json   # then make the change
//   node scripts/lean/hook-cost.mjs --json > /tmp/after.json
//   node scripts/lean/hook-savings.mjs /tmp/before.json /tmp/after.json
// Input shape (hook-cost.mjs --json; other keys are ignored, and so is "hooks": no config path is printed):
//   { "targets": [{ "target": "codex", "fixed": { "bytes": 120 }, "excerpt": { "bytes": 300 }, "total": { "bytes": 420 } }],
//     "totals": { "fixed": { "bytes": 240 }, "excerpt": { "bytes": 600 }, "total": { "bytes": 840 } } }
// A realistic change: the hook header grew by 20 bytes and the state excerpt lost 20 bytes on each target:
//   SessionStart hook bytes saved per target (before minus after; negative means it grew)
//   target           fixed   excerpt     total
//   claude-code        -20       +20         0
//   codex              -20       +20         0
//   all                -40       +40         0
// The no-change control (the same report on both sides) prints 0 in every column.
// Output holds target names and UTF-8 byte counts only, never the excerpt's text or a hook config path.
// Exit 0: a report. Exit 2: bad arguments or input (different targets, a target listed twice, fixed + excerpt not
// equal to total, totals that don't add up, or bytes that aren't whole numbers small enough to count exactly).
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: hook-savings.mjs [--json] <before.json> <after.json>";
export const LABEL = "SessionStart hook bytes saved per target: before minus after, fixed text and docs/state.md excerpt apart.";
const PARTS = ["fixed", "excerpt", "total"];

class InputError extends Error {}

const isBytes = (v) => Number.isSafeInteger(v) && v >= 0;
const KIT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** { fixed, excerpt, total } bytes from one hook-cost entry, checked to add up. */
function readParts(entry, where) {
  const out = {};
  for (const p of PARTS) {
    if (!isBytes(entry?.[p]?.bytes)) throw new InputError(`${where}.${p}.bytes: expected a whole number of bytes no larger than ${Number.MAX_SAFE_INTEGER}`);
    out[p] = entry[p].bytes;
  }
  // Separators sit in the fixed text once; if fixed + excerpt is off the total, one was dropped or counted twice.
  if (out.fixed + out.excerpt !== out.total) throw new InputError(`${where}: fixed ${out.fixed} + excerpt ${out.excerpt} is not the total ${out.total}`);
  return out;
}

/** A hook-cost report as Map(target -> parts). Throws InputError on bad input. */
function readReport(report, side) {
  if (!Array.isArray(report?.targets)) throw new InputError(`${side}: expected hook-cost --json output with "targets"`);
  const targets = new Map();
  report.targets.forEach((t, i) => {
    const where = `${side}.targets[${i}]`;
    if (typeof t?.target !== "string" || !KIT_NAME.test(t.target)) throw new InputError(`${where}.target: not a known target identifier`);
    if (targets.has(t.target)) throw new InputError(`${side}: target ${t.target} is listed twice`);
    targets.set(t.target, readParts(t, where));
  });
  if (report.totals !== undefined) {
    const totals = readParts(report.totals, `${side}.totals`);
    for (const p of PARTS) {
      const sum = [...targets.values()].reduce((n, t) => n + t[p], 0);
      if (totals[p] !== sum) throw new InputError(`${side}.totals.${p}: ${totals[p]} is not the sum of its targets (${sum})`);
    }
  }
  return targets;
}

const saving = (a, b) => Object.fromEntries(PARTS.map((p) => [p, { before: a[p], after: b[p], saved: a[p] - b[p] }]));

/** Signed fixed, excerpt and total savings per target for two parsed hook-cost reports. Throws InputError on bad input. */
export function compare(before, after) {
  const a = readReport(before, "before");
  const b = readReport(after, "after");
  const names = [...a.keys()];
  if (names.length !== b.size || names.some((n) => !b.has(n))) {
    throw new InputError(`before has targets ${names.join(", ") || "none"} but after has ${[...b.keys()].join(", ") || "none"}`);
  }
  const targets = names.sort().map((target) => ({ target, ...saving(a.get(target), b.get(target)) }));
  const sum = (side) => Object.fromEntries(PARTS.map((p) => [p, names.reduce((n, t) => n + side.get(t)[p], 0)]));
  const totals = saving(sum(a), sum(b));
  for (const t of [...targets, totals]) {
    if (t.fixed.saved + t.excerpt.saved !== t.total.saved) throw new Error(`${t.target ?? "all"}: fixed and excerpt savings don't add up to the total`);
  }
  return { label: LABEL, targets, totals };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

/** The plain-text report: per target, the signed fixed, excerpt and total savings, then all targets together. */
export function format(result) {
  const row = (name, s) => `${name.padEnd(12)}${PARTS.map((p) => signed(s[p].saved).padStart(10)).join("")}`;
  return [
    "SessionStart hook bytes saved per target (before minus after; negative means it grew)",
    `${"target".padEnd(12)}${PARTS.map((p) => p.padStart(10)).join("")}`,
    ...result.targets.map((t) => row(t.target, t)),
    row("all", result.totals),
  ].join("\n") + "\n";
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
    process.stderr.write(`hook-savings: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
