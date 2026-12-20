#!/usr/bin/env node
// #3013 slice 2 (for #2481, #2482): rule 6 ("stay inside the fence") as a compact before/after comparison, read from
// saved module-scope.mjs window counts. The unit is the change: a change with several outside paths is one change
// outside, and its paths are shown apart. Changes with no fence (no declared modules) or no file list stay apart as
// unknown, never in the denominator. A missing window or count is named as missing evidence, never read as zero.
// It reads only its input file: no network, no logs, no other files. Fixture results demonstrate the calculation
// only; they cannot establish a live M1 pass.
//   node scripts/lean/scope-proof.mjs [--json] <counts.json>
//   node scripts/lean/scope-proof.mjs [--json] --example      (the worked example below, no file needed)
// Input: what `module-scope.mjs --json` (or scope-days.mjs --json) writes for windows:
//   { "windows": { "before": { "changes": 3, "in": 1, "out": 1, "unknown": 1, "outsideFiles": 2, "inRate": 0.5 },
//                  "after": { "unmeasured": true } } }
// Worked example: before holds one change outside its fence on two paths, one inside, one with no module list;
// after holds two changes inside. Output:
//   before: 1 of 2 changes inside their fence (50%); 1 outside on 2 paths; 1 without a fence or file list, kept apart
//   after: 2 of 2 changes inside their fence (100%); 0 outside on 0 paths; 0 without a fence or file list, kept apart
//   difference (after - before): inside share +0.5
// Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { moduleScope } from "./module-scope.mjs";

const USAGE = "usage: scope-proof.mjs [--json] <counts.json> | --example";
const WINDOWS = ["before", "after"];
const COUNTS = ["changes", "in", "out", "unknown", "outsideFiles"];

class InputError extends Error {}

/** The worked example's changes, synthetic, measured by module-scope.mjs itself. */
export const EXAMPLE = {
  windows: {
    before: [
      { pr: 1, modules: "src/cart", files: ["src/cart/item.ts", "src/api/a.ts", "src/ui/b.ts"] },
      { pr: 2, modules: "src/cart", files: ["src/cart/total.ts"] },
      { pr: 3, modules: null, files: ["src/cart/item.ts"] },
    ],
    after: [
      { pr: 4, modules: "src/api", files: ["src/api/a.ts"] },
      { pr: 5, modules: ["src/ui", "src/cart"], files: ["src/ui/b.ts", "src/cart/item.ts"] },
    ],
  },
};

const round3 = (n) => Math.round(n * 1000) / 1000;
const isCount = (v) => Number.isInteger(v) && v >= 0;

/** One window's comparison row, or its missing evidence. Throws InputError when saved counts contradict themselves. */
function windowRow(saved, where) {
  if (saved === undefined || saved === null) return { missing: [`${where}: no saved counts`] };
  if (typeof saved !== "object" || Array.isArray(saved)) throw new InputError(`${where}: expected saved counts`);
  if (saved.unmeasured === true) return { missing: [`${where}: unmeasured`] };
  const missing = COUNTS.filter((k) => saved[k] === undefined || saved[k] === null).map((k) => `${where}.${k}: absent`);
  if (missing.length) return { missing };
  for (const k of COUNTS) if (!isCount(saved[k])) throw new InputError(`${where}.${k}: expected a whole count`);
  if (saved.in + saved.out + saved.unknown !== saved.changes) throw new InputError(`${where}: in + out + unknown is not changes`);
  if (saved.outsideFiles < saved.out) throw new InputError(`${where}: fewer outside paths than changes outside`);
  const known = saved.in + saved.out;
  const share = known ? saved.in / known : null;
  if (saved.inRate !== undefined && (saved.inRate === null ? share !== null : share === null || Math.abs(saved.inRate - share) > 1e-9)) {
    throw new InputError(`${where}.inRate: disagrees with its counts`);
  }
  return { inside: saved.in, outside: saved.out, known, unknown: saved.unknown, changes: saved.changes, outsidePaths: saved.outsideFiles, share };
}

/** The rule 6 comparison from saved module-scope window counts. */
export function scopeProof(input) {
  if (!input || typeof input !== "object") throw new InputError("input: expected { windows }");
  const saved = input.windows;
  if (saved !== undefined && (saved === null || typeof saved !== "object" || Array.isArray(saved))) throw new InputError("windows: expected an object");
  const windows = Object.fromEntries(WINDOWS.map((w) => [w, windowRow(saved?.[w], `windows.${w}`)]));
  const missing = WINDOWS.flatMap((w) => windows[w].missing ?? []);
  const shares = WINDOWS.map((w) => windows[w].share ?? null);
  const comparable = shares.every((s) => s !== null);
  return {
    rule: 6,
    unit: "change",
    windows,
    difference: { share: comparable ? round3(shares[1] - shares[0]) : null },
    missing,
  };
}

/** The worked example: module-scope.mjs measures the synthetic changes, then the comparison reads its counts. */
export function example() {
  return scopeProof(JSON.parse(JSON.stringify(moduleScope(EXAMPLE))));
}

const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
function line(name, row) {
  if (row.missing) return `${name}: missing evidence (${row.missing.join("; ")})\n`;
  const share = row.share === null ? "no known changes" : `${Math.round(row.share * 100)}%`;
  return `${name}: ${row.inside} of ${row.known} changes inside their fence (${share}); ${row.outside} outside on ${row.outsidePaths} paths; ${row.unknown} without a fence or file list, kept apart\n`;
}

/** Plain-text report: one line per window, then the difference or why there is none. */
export function format(result) {
  const diff = result.difference.share;
  let why = "not comparable (a window has no known changes)";
  if (result.missing.length) why = `not comparable, missing evidence: ${result.missing.join("; ")}`;
  return WINDOWS.map((w) => line(w, result.windows[w])).join("") + `difference (after - before): ${diff === null ? why : `inside share ${signed(diff)}`}\n`;
}

function main(argv) {
  const json = argv.includes("--json");
  const rest = argv.filter((a) => a !== "--json");
  const isExample = rest.length === 1 && rest[0] === "--example";
  if (rest.length !== 1 || (!isExample && rest[0].startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = isExample ? example() : scopeProof(JSON.parse(readFileSync(rest[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`scope-proof: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
