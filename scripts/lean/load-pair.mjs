#!/usr/bin/env node
// #3012 slice 3 (for #2481, #2482): joins two saved `load-kinds.mjs --json` results by kit skill, before and after a
// move, and shows the entry, reference and total read changes separately, so a read moved from SKILL.md into a
// reference stays visible instead of cancelling out. Change is after minus before. A skill missing from one report, or
// a report that read no log files, is shown as missing evidence, never as zero. It reads only the two files it is given.
//   node scripts/lean/load-pair.mjs [--json] [--skill <name>] <before.json> <after.json>
// Worked example (run from the repo root, with two saved sets of session logs):
//   node scripts/lean/load-kinds.mjs --json <logs before the move> > /tmp/before.json
//   node scripts/lean/load-kinds.mjs --json <logs after the move> > /tmp/after.json
//   node scripts/lean/load-pair.mjs --skill ask /tmp/before.json /tmp/after.json
//   ask: entry 1 -> 0 (-1), reference 2 -> 3 (+1), loads 3 -> 3 (0): moved to references
// Output holds kit skill names and counts only. "(other)" is not a kit skill, so it is left out of the join.
// Exit 0: a report. Exit 2: bad arguments, a missing file, or input that is not load-kinds output.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: load-pair.mjs [--json] [--skill <name>] <before.json> <after.json>";
/** load-kinds.mjs's bucket for names that are not kit skills. */
const OTHER = "(other)";
const KINDS = ["entry", "reference", "loads"];

class InputError extends Error {}

const isCount = (v) => Number.isSafeInteger(v) && v >= 0;

/** One load-kinds report as Map(skill -> counts), or undefined when it read no log files. Throws InputError. */
function bySkill(report, side) {
  if (!report || typeof report !== "object" || !report.skills || typeof report.skills !== "object") {
    throw new InputError(`${side}: expected load-kinds --json output with "files" and "skills"`);
  }
  if (!isCount(report.files)) throw new InputError(`${side}.files: expected a whole number of log files`);
  const skills = new Map();
  for (const [name, row] of Object.entries(report.skills)) {
    if (name === OTHER) continue;
    for (const k of KINDS) if (!isCount(row?.[k])) throw new InputError(`${side}.skills.${name}.${k}: expected a whole number`);
    // load-kinds' definition: every load is either an entry read or a reference read.
    if (row.entry + row.reference !== row.loads) throw new InputError(`${side}.skills.${name}: loads ${row.loads} is not entry + reference`);
    skills.set(name, { entry: row.entry, reference: row.reference, loads: row.loads });
  }
  // Zero log files means nothing was observed: its zeros are not measurements.
  return report.files === 0 ? undefined : skills;
}

/** How the reads changed, in words: moved, fewer, more or the same. */
function reading(d) {
  if (d.loads < 0) return "fewer reads";
  if (d.loads > 0) return "more reads";
  if (d.entry < 0) return "moved to references";
  if (d.entry > 0) return "moved to the entry";
  return "no change";
}

/** Joins two parsed load-kinds reports by kit skill. `only` limits it to one skill. Throws InputError on bad input. */
export function pair(before, after, only) {
  const sides = { before: bySkill(before, "before"), after: bySkill(after, "after") };
  const names = only !== undefined ? [only] : [...new Set([...(sides.before?.keys() ?? []), ...(sides.after?.keys() ?? [])])].sort();
  const skills = names.map((skill) => {
    const was = sides.before?.get(skill) ?? null;
    const now = sides.after?.get(skill) ?? null;
    const missing = [];
    for (const [side, row] of [["before", was], ["after", now]]) {
      if (row) continue;
      missing.push(sides[side] ? `${skill} is not in the ${side} report` : `the ${side} report read no log files`);
    }
    if (missing.length) return { skill, before: was, after: now, change: null, reading: "missing evidence", missing };
    const change = Object.fromEntries(KINDS.map((k) => [k, now[k] - was[k]]));
    return { skill, before: was, after: now, change, reading: reading(change), missing: [] };
  });
  return { files: { before: before.files, after: after.files }, skills };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

/** One line per skill: each kind's before, after and signed change, then how the reads changed. */
export function format(result) {
  const lines = [`Skill file loads, before (${result.files.before} log files) and after (${result.files.after}). Change = after minus before.`, ""];
  for (const s of result.skills) {
    const kinds = KINDS.map((k) => {
      const was = s.before ? s.before[k] : "missing";
      const now = s.after ? s.after[k] : "missing";
      return `${k} ${was} -> ${now}${s.change ? ` (${signed(s.change[k])})` : ""}`;
    });
    const why = s.missing.length ? `missing evidence: ${s.missing.join("; ")}` : s.reading;
    lines.push(`${s.skill}: ${kinds.join(", ")}: ${why}`);
  }
  return `${lines.join("\n")}\n`;
}

function parse(argv) {
  const opts = { json: false, skill: undefined, files: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if (argv[i] === "--skill" && argv[i + 1]) opts.skill = argv[++i];
    else if (argv[i].startsWith("-")) return undefined;
    else opts.files.push(argv[i]);
  }
  return opts.files.length === 2 && opts.skill !== OTHER ? opts : undefined;
}

function read(file, side) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) throw new InputError(`${side}: input is not valid JSON`);
    if (error?.code === "ENOENT") throw new InputError(`${side}: input file not found`);
    throw error;
  }
}

function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = pair(read(opts.files[0], "before"), read(opts.files[1], "after"), opts.skill);
    process.stdout.write(opts.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    process.stderr.write(`load-pair: ${error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
