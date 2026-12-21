#!/usr/bin/env node
// #3101 slice 5: does the measured checkout match the kit a user receives? Reads two saved outputs, with no hand
// transcription: a `bundled-context.mjs --json` result (the kit tree's startup bytes per target) and a
// `context-size.mjs --json` output (the checkout's startup bytes per target). Per target: checkout bytes, bundle bytes
// and the signed difference, bundle minus checkout (bundled-context.mjs's sign: positive means the kit a user receives
// starts bigger than the measured checkout). Each client stands alone: nothing is averaged or summed across targets.
// A target with no bundle measurement, or whose saved bundle comparison is incomplete, is "absent", never a match and
// never a zero difference. Output holds target names and numbers only, never sources, roots or paths. It only reads
// the two files it is given: no network, no git, no writes.
//   node scripts/lean/result-bundle.mjs [--json] <bundled-context.json> <context-size.json>   ("-" for one: stdin)
// Example (run from the repo root):
//   node scripts/lean/bundled-context.mjs --json > /tmp/bundle.json
//   node scripts/lean/context-size.mjs --json | node scripts/lean/result-bundle.mjs --json /tmp/bundle.json -
// Exit 0: every target compared (matching or not). Exit 1: the report printed, but a target is absent or malformed on
// either side (an empty input included). Exit 2: bad arguments, or input that isn't the expected command's output.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TARGETS } from "./context-size.mjs";

const USAGE = "usage: result-bundle.mjs [--json] <bundled-context.json> <context-size.json>   (one of them may be -)";

class InputError extends Error {}

const isBytes = (v) => Number.isSafeInteger(v) && v >= 0;

/** `{ name: entry }` from an output's `targets` array; a repeated name maps to null (malformed, never picked). */
function byTarget(report, label) {
  if (!report || typeof report !== "object" || !Array.isArray(report.targets)) {
    throw new InputError(`${label} input has no targets list`);
  }
  const map = new Map();
  for (const entry of report.targets) {
    if (!entry || typeof entry.target !== "string" || !entry.target) throw new InputError(`${label} input has a target with no name`);
    map.set(entry.target, map.has(entry.target) ? null : entry);
  }
  return map;
}

/** The checkout side of one target: `{ bytes }` or `{ status, reason }`. */
function checkoutSide(map, target) {
  if (!map.has(target)) return { status: "absent", reason: "no checkout measurement" };
  const entry = map.get(target);
  if (entry === null) return { status: "malformed", reason: "checkout target listed twice" };
  if (!isBytes(entry.bytes)) return { status: "malformed", reason: "checkout bytes are not a whole number" };
  return { bytes: entry.bytes };
}

/** The bundle side of one target: `{ bytes }` or `{ status, reason }`. */
function bundleSide(map, target) {
  if (!map.has(target)) return { status: "absent", reason: "no bundle measurement" };
  const entry = map.get(target);
  if (entry === null) return { status: "malformed", reason: "bundle target listed twice" };
  if (entry.complete !== true || entry.status === "incomplete") return { status: "absent", reason: "bundle comparison incomplete" };
  if (!isBytes(entry.bundleBytes)) return { status: "malformed", reason: "bundle bytes are not a whole number" };
  return { bytes: entry.bundleBytes };
}

/** Per target, the kit against the checkout. Throws InputError on input that isn't the two commands' output. */
export function resultBundle(bundled, checkout) {
  const bundles = byTarget(bundled, "bundled-context");
  const checkouts = byTarget(checkout, "context-size");
  const names = [...new Set([...Object.keys(TARGETS), ...checkouts.keys(), ...bundles.keys()])];
  const targets = names.map((target) => {
    const c = checkoutSide(checkouts, target);
    const b = bundleSide(bundles, target);
    const row = { target, checkoutBytes: c.bytes ?? null, bundleBytes: b.bytes ?? null, difference: null };
    const gap = [c, b].find((s) => s.status === "malformed") ?? [c, b].find((s) => s.status === "absent");
    if (gap) return { ...row, status: gap.status, reason: gap.reason };
    const difference = b.bytes - c.bytes;
    return { ...row, difference, status: difference === 0 ? "match" : "differs" };
  });
  const count = (status) => targets.filter((t) => t.status === status).length;
  const compared = count("match") + count("differs");
  return {
    complete: compared === targets.length && targets.length > 0,
    allMatch: compared === targets.length && targets.length > 0 && count("differs") === 0,
    total: targets.length,
    compared,
    matching: count("match"),
    differing: count("differs"),
    absent: count("absent"),
    malformed: count("malformed"),
    targets,
  };
}

const signed = (n) => (n === null ? "?" : n > 0 ? `+${n}` : String(n));

/** The plain-text report: one row per target, then the counts or why the result is incomplete. */
export function format(result) {
  const cell = (v, w = 9) => String(v ?? "?").padStart(w);
  const lines = [
    "Kit a user receives vs the measured checkout, startup bytes per target (difference = bundle - checkout)",
    "",
    `${"checkout".padStart(9)}  ${"bundle".padStart(9)}  ${"diff".padStart(9)}  ${"result".padEnd(9)}  target`,
  ];
  for (const t of result.targets) {
    const verdict = { match: "MATCH", differs: "DIFFERS", absent: "ABSENT", malformed: "MALFORMED" }[t.status];
    lines.push(`${cell(t.checkoutBytes)}  ${cell(t.bundleBytes)}  ${cell(signed(t.difference))}  ${verdict.padEnd(9)}  ${t.target}${t.reason ? ` (${t.reason})` : ""}`);
  }
  lines.push("", result.complete
    ? `${result.matching} of ${result.total} targets match; ${result.differing} differ.`
    : `Incomplete: ${result.compared} of ${result.total} targets compared; absent or malformed ones are not matches.`);
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 2 || files.every((f) => f === "-") || files.some((f) => f !== "-" && f.startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const [bundled, checkout] = files.map((f) => JSON.parse(readFileSync(f === "-" ? 0 : f, "utf8")));
    const result = resultBundle(bundled, checkout);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.complete ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`result-bundle: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
