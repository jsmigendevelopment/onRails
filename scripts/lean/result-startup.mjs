#!/usr/bin/env node
// #3101 slice 1: the M1 startup result for both targets from one saved `context-size.mjs --json` output, with no hand
// transcription. m1-remaining.mjs (used as is, with its default 8,958 B limit) gives each target's status and the bytes
// still to cut; this adds each target's own recorded baseline from docs/lean-core.md and how far below it the target
// now is, in percent. Targets are never averaged or summed: each client stands alone. A missing or malformed target, or
// one with no recorded baseline, keeps a null percentage, never zero. Output holds target names and numbers only, never
// sources or paths. It only reads the one file it is given (or stdin): no network, no git, no writes.
//   node scripts/lean/result-startup.mjs [--json] [<context-size.json>]   (no file, or "-": read stdin)
// Example (run from the repo root):
//   node scripts/lean/context-size.mjs --json | node scripts/lean/result-startup.mjs --json
// Exit 0: every target present with a valid count (passing or not). Exit 1: the report printed, but a target is missing
// or malformed (an empty targets list included). Exit 2: bad arguments, or input that isn't context-size --json output.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { remaining } from "./m1-remaining.mjs";

const USAGE = "usage: result-startup.mjs [--json] [<context-size.json> | -]";
/** The recorded per-target baseline in docs/lean-core.md ("Baseline (#2478)", aimain 275966cf). */
export const BASELINE = { "claude-code": 14930, codex: 14929 };
/** The M1 target: this many percent below the baseline (docs/lean-core.md, "M1 target"). */
export const M1_REDUCTION_PCT = 40;

class InputError extends Error {}

/** Percent below the baseline, to two decimals; null when either side is unknown. */
const belowPct = (bytes, baseline) =>
  bytes === null || !baseline ? null : Math.round(((baseline - bytes) / baseline) * 10000) / 100;

/** m1-remaining's rows with each target's own baseline and percentage. Throws on input that isn't context-size output. */
export function resultStartup(report) {
  let base;
  try {
    base = remaining(report);
  } catch (error) {
    // m1-remaining.mjs doesn't export its InputError class; anything else is a bug and stays loud.
    if (error?.constructor?.name !== "InputError") throw error;
    throw new InputError(error.message, { cause: error });
  }
  const targets = base.targets.map(({ target, status, bytes, limit, toCut, passes, reason }) => {
    const baseline = BASELINE[target] ?? null;
    const row = { target, status, bytes, baseline, limit, toCut, belowBaselinePct: belowPct(bytes, baseline), passes };
    return reason ? { ...row, reason } : row;
  });
  return {
    limit: base.limit,
    reductionTargetPct: M1_REDUCTION_PCT,
    complete: base.complete,
    allPass: base.allPass,
    measured: targets.filter((t) => t.bytes !== null).length,
    passing: targets.filter((t) => t.passes).length,
    targets,
  };
}

/** The plain-text report: one row per target, then the pass count or why the result is incomplete. */
export function format(result) {
  const cell = (v, w = 8) => String(v ?? "?").padStart(w);
  const pct = (v) => cell(v === null ? null : `${v.toFixed(2)}%`, 9);
  const lines = [
    `M1 startup result per target (limit ${result.limit} B, ${result.reductionTargetPct}% below each target's baseline)`,
    "",
    `${"current".padStart(8)}  ${"baseline".padStart(8)}  ${"limit".padStart(8)}  ${"to cut".padStart(8)}  ${"below".padStart(9)}  ${"result".padEnd(9)}  target`,
  ];
  for (const t of result.targets) {
    const verdict = { pass: "PASS", fail: "FAIL", missing: "MISSING", malformed: "MALFORMED" }[t.status];
    lines.push(`${cell(t.bytes)}  ${cell(t.baseline)}  ${cell(t.limit)}  ${cell(t.toCut)}  ${pct(t.belowBaselinePct)}  ${verdict.padEnd(9)}  ${t.target}${t.reason ? ` (${t.reason})` : ""}`);
  }
  lines.push("", result.complete
    ? `${result.passing} of ${result.targets.length} targets pass.`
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
    const result = resultStartup(JSON.parse(input));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.complete ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`result-startup: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
