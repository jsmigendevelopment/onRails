#!/usr/bin/env node
// #2573 (for #2481 and #2482): compares two saved `context-size.mjs --json` outputs, before and after a change, and
// shows the signed bytes saved per target and per component: instructions, skill listings and hook output. Saved is
// before minus after, so a component that grew shows a negative number. #2539's absolute per-target report stays
// separate: this one only explains the difference. It only reads the two files it is given: no network, no git, no logs.
//   node scripts/lean/context-delta.mjs [--json] <before.json> <after.json>
// Example (run from the repo root):
//   node scripts/lean/context-size.mjs --json > /tmp/before.json   # then make the change
//   node scripts/lean/context-size.mjs --json > /tmp/after.json
//   node scripts/lean/context-delta.mjs /tmp/before.json /tmp/after.json
// Output holds target names, component names and byte counts only, never sources or file text.
// Exit 0: a report. Exit 2: bad arguments or input (a target or component missing from one side, totals that don't
// add up, bytes that aren't whole numbers or are too large to count exactly).
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BYTES_PER_TOKEN } from "./context-size.mjs";

const USAGE = "usage: context-delta.mjs [--json] <before.json> <after.json>";
/** The parts context-size.mjs measures, in report order, with the label this report gives each. */
export const COMPONENTS = [
  { part: "instructions", label: "instructions" },
  { part: "skills", label: "skill listings" },
  { part: "hook", label: "hook output" },
];

class InputError extends Error {}

// Safe integers only (#2891): past 2**53 - 1, sums and differences round silently, so a report could pass the
// total check and still give wrong deltas.
const isBytes = (v) => Number.isSafeInteger(v) && v >= 0;

/** A context-size report's targets as Map(target -> Map(part -> bytes)). Throws InputError on bad input. */
function byTarget(report, side) {
  if (!report || !Array.isArray(report.targets)) throw new InputError(`${side}: expected context-size --json output with "targets"`);
  const targets = new Map();
  report.targets.forEach((t, i) => {
    const where = `${side}.targets[${i}]`;
    if (typeof t?.target !== "string" || t.target === "") throw new InputError(`${where}.target: expected a nonempty string`);
    if (targets.has(t.target)) throw new InputError(`${where}: ${t.target} is listed twice`);
    if (!Array.isArray(t.parts)) throw new InputError(`${where}.parts: expected an array`);
    const parts = new Map();
    for (const p of t.parts) {
      if (!COMPONENTS.some((c) => c.part === p?.part)) throw new InputError(`${where}: unknown part ${JSON.stringify(p?.part)}`);
      if (parts.has(p.part)) throw new InputError(`${where}: part ${p.part} is listed twice`);
      if (!isBytes(p.bytes)) throw new InputError(`${where}.${p.part}.bytes: expected a whole number of bytes no larger than ${Number.MAX_SAFE_INTEGER}`);
      parts.set(p.part, p.bytes);
    }
    for (const c of COMPONENTS) if (!parts.has(c.part)) throw new InputError(`${where}: part ${c.part} is missing`);
    if (!isBytes(t.bytes)) throw new InputError(`${where}.bytes: expected a whole number of bytes no larger than ${Number.MAX_SAFE_INTEGER}`);
    const sum = [...parts.values()].reduce((a, b) => a + b, 0);
    if (!isBytes(sum)) throw new InputError(`${where}: the sum of its parts is larger than ${Number.MAX_SAFE_INTEGER} bytes`);
    if (t.bytes !== sum) throw new InputError(`${where}: total ${t.bytes} is not the sum of its parts (${sum})`);
    targets.set(t.target, parts);
  });
  return targets;
}

/** The signed savings per target and component for two parsed context-size reports. Throws InputError on bad input. */
export function compare(before, after) {
  const a = byTarget(before, "before");
  const b = byTarget(after, "after");
  for (const name of a.keys()) if (!b.has(name)) throw new InputError(`target ${name} is in before but not in after`);
  for (const name of b.keys()) if (!a.has(name)) throw new InputError(`target ${name} is in after but not in before`);
  const targets = [...a.keys()].map((target) => {
    const components = COMPONENTS.map(({ part, label }) => {
      const was = a.get(target).get(part);
      const now = b.get(target).get(part);
      return { component: label, before: was, after: now, saved: was - now };
    });
    const sum = (key) => components.reduce((total, c) => total + c[key], 0);
    return { target, components, before: sum("before"), after: sum("after"), saved: sum("saved") };
  });
  return { bytesPerToken: before.bytesPerToken ?? BYTES_PER_TOKEN, targets };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

/** The plain-text report: per target, each component's before, after and signed bytes saved, then the total. */
export function format(result) {
  const row = (before, after, saved, label) => `${String(before).padStart(8)}  ${String(after).padStart(8)}  ${signed(saved).padStart(8)}  ${label}`;
  const lines = ["Bytes saved before the first user turn (before minus after; negative means it grew)"];
  for (const t of result.targets) {
    lines.push("", t.target, `${"before".padStart(8)}  ${"after".padStart(8)}  ${"saved".padStart(8)}`);
    for (const c of t.components) lines.push(row(c.before, c.after, c.saved, c.component));
    lines.push(row(t.before, t.after, t.saved, "total"));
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
    const [before, after] = files.map((f) => JSON.parse(readFileSync(f, "utf8")));
    const result = compare(before, after);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`context-delta: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
