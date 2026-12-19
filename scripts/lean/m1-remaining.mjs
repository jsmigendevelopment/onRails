#!/usr/bin/env node
// #2539 (for #2481): reads one saved `context-size.mjs --json` output and shows, per lean-core target, the current
// startup bytes, the M1 limit from docs/lean-core.md (8,958 B), the bytes still to cut and whether the target passes.
// A target that context-size.mjs measures but the input lacks is reported as missing, and a count that isn't a whole
// number of bytes (or doesn't match its parts) as malformed: neither is ever treated as zero. When a target lists parts,
// each startup component (instructions, skills, hook) must appear exactly once, in any order; a totals-only target
// (no parts) is still accepted. #2573's context-delta.mjs
// explains a difference between two runs; this one reports the absolute distance to the limit. It only reads the one
// file it is given (or stdin): no network, no git, no writes.
//   node scripts/lean/m1-remaining.mjs [--json] [<context-size.json>]   (no file, or "-": read stdin)
// Example (run from the repo root):
//   node scripts/lean/context-size.mjs --json | node scripts/lean/m1-remaining.mjs
// Exit 0: every target present with a valid count (passing or not). Exit 1: the report printed, but a target is missing
// or malformed. Exit 2: bad arguments, or input that isn't context-size --json output.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TARGETS } from "./context-size.mjs";

const USAGE = "usage: m1-remaining.mjs [--json] [<context-size.json> | -]";
/** The M1 per-target limit in docs/lean-core.md: 40% under the frozen baseline. */
export const M1_LIMIT = 8958;
/** The targets context-size.mjs measures, in its order. Each must appear in the input. */
export const EXPECTED = Object.keys(TARGETS);
/** The startup components context-size.mjs splits each target into. When a target lists parts, each must appear once. */
export const EXPECTED_PARTS = ["instructions", "skills", "hook"];

class InputError extends Error {}

const isBytes = (v) => Number.isInteger(v) && v >= 0;

/** Why a parts list isn't exactly one of each expected component (any order), or null when it is. #2891 slice 1. */
function partSet(parts) {
  const seen = new Map();
  for (const p of parts) seen.set(p?.part, (seen.get(p?.part) ?? 0) + 1);
  const twice = EXPECTED_PARTS.filter((name) => seen.get(name) > 1);
  if (twice.length) return `part ${twice.map((n) => JSON.stringify(n)).join(", ")} is listed more than once`;
  const absent = EXPECTED_PARTS.filter((name) => !seen.has(name));
  if (absent.length) return `part ${absent.map((n) => JSON.stringify(n)).join(", ")} is missing`;
  const other = [...seen.keys()].filter((name) => !EXPECTED_PARTS.includes(name));
  if (other.length) return `part ${other.map((n) => JSON.stringify(n ?? null)).join(", ")} is not a startup component`;
  return null;
}

/** Why a target's count can't be used, or null when it can. */
function malformed(t) {
  if (!isBytes(t.bytes)) return `bytes ${JSON.stringify(t.bytes ?? null)} is not a whole number of bytes`;
  if (t.parts === undefined) return null;
  if (!Array.isArray(t.parts)) return "parts is not an array";
  const bad = t.parts.find((p) => !isBytes(p?.bytes));
  if (bad) return `part ${JSON.stringify(bad?.part ?? null)} has bytes ${JSON.stringify(bad?.bytes ?? null)}, not a whole number`;
  const set = partSet(t.parts);
  if (set) return set;
  const sum = t.parts.reduce((total, p) => total + p.bytes, 0);
  return sum === t.bytes ? null : `total ${t.bytes} is not the sum of its parts (${sum})`;
}

/** One row per target: expected targets first, in order, then any others the input has. Throws InputError on bad shape. */
export function remaining(report, limit = M1_LIMIT) {
  if (!report || !Array.isArray(report.targets)) throw new InputError('expected context-size --json output with "targets"');
  const given = new Map();
  report.targets.forEach((t, i) => {
    if (typeof t?.target !== "string" || t.target === "") throw new InputError(`targets[${i}].target: expected a nonempty string`);
    if (given.has(t.target)) throw new InputError(`targets[${i}]: ${t.target} is listed twice`);
    given.set(t.target, t);
  });
  const names = [...EXPECTED, ...[...given.keys()].filter((name) => !EXPECTED.includes(name))];
  const targets = names.map((target) => {
    const t = given.get(target);
    if (!t) return { target, status: "missing", bytes: null, limit, toCut: null, passes: null, reason: "not in the input" };
    const reason = malformed(t);
    if (reason) return { target, status: "malformed", bytes: null, limit, toCut: null, passes: null, reason };
    const toCut = Math.max(0, t.bytes - limit);
    return { target, status: toCut === 0 ? "pass" : "fail", bytes: t.bytes, limit, toCut, passes: toCut === 0 };
  });
  const complete = targets.every((t) => t.status === "pass" || t.status === "fail");
  return { limit, complete, allPass: complete && targets.every((t) => t.passes), targets };
}

/** The plain-text report: one row per target, then a line for anything missing or malformed. */
export function format(result) {
  const cell = (v) => String(v ?? "?").padStart(8);
  const lines = [
    `M1 startup bytes per target (limit ${result.limit} B each, docs/lean-core.md)`,
    "",
    `${"current".padStart(8)}  ${"limit".padStart(8)}  ${"to cut".padStart(8)}  ${"result".padEnd(9)}  target`,
  ];
  for (const t of result.targets) {
    const verdict = { pass: "PASS", fail: "FAIL", missing: "MISSING", malformed: "MALFORMED" }[t.status];
    lines.push(`${cell(t.bytes)}  ${cell(t.limit)}  ${cell(t.toCut)}  ${verdict.padEnd(9)}  ${t.target}${t.reason ? ` (${t.reason})` : ""}`);
  }
  const passing = result.targets.filter((t) => t.passes).length;
  lines.push("", result.complete
    ? `${passing} of ${result.targets.length} targets pass.`
    : "Incomplete: a target is missing or malformed, so this is not a full M1 result.");
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length > 1 || (files[0] && files[0] !== "-" && files[0].startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const input = readFileSync(files[0] && files[0] !== "-" ? files[0] : 0, "utf8");
    const result = remaining(JSON.parse(input));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.complete ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`m1-remaining: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
