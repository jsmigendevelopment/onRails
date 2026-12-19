#!/usr/bin/env node
// #2970 slice 2 (for #2482): which skills' listing lines saved or cost startup bytes. It compares two saved
// `listing-cost.mjs --json` reports for the same target, before and after a change, and matches rows by skill name.
// A row's bytes are its whole `- name: description` line with its LF, so a removed skill saves its newline too and an
// added skill shows as negative savings. Saved is before minus after; the rows add up to the listing delta, which the
// command checks before it prints. It only reads the two files it is given: no network, no git, no logs, no writes.
//   node scripts/lean/listing-savings.mjs [--json] <before.json> <after.json>
// Example (run from the repo root):
//   node scripts/lean/listing-cost.mjs --json --target codex > /tmp/before.json   # then make the change
//   node scripts/lean/listing-cost.mjs --json --target codex > /tmp/after.json
//   node scripts/lean/listing-savings.mjs /tmp/before.json /tmp/after.json
// Input shape (listing-cost.mjs --json; other keys are ignored):
//   { "target": "codex", "rows": [{ "skill": "ask", "bytes": 18 }, ...], "totals": { "skills": 3, "bytes": 52 } }
// A realistic change: ask's description shortened by 8 bytes, retro removed (a 19-byte line), qa added (a 12-byte line):
//   Listing bytes saved per skill, target codex (before minus after; negative means it grew)
//     before     after     saved  change     skill
//         19         0       +19  removed    retro
//         18        10        +8  shortened  ask
//         15        15         0  unchanged  build
//          0        12       -12  added      qa
//         52        37       +15  total
// The no-change control (the same report on both sides) prints every row as unchanged and a total saving of 0.
// Output holds the target, kit skill names and UTF-8 byte counts only, never descriptions, sources or paths.
// Exit 0: a report. Exit 2: bad arguments or input (different targets, a skill listed twice, a name that is not a
// kit identifier, totals that don't add up, or bytes that aren't whole numbers small enough to count exactly).
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: listing-savings.mjs [--json] <before.json> <after.json>";
export const LABEL = "Listing bytes saved per skill: before minus after, each `- name: description` line with its LF.";

class InputError extends Error {}

// Safe integers only: past 2**53 - 1, sums round silently and the totals check could pass on wrong numbers.
const isBytes = (v) => Number.isSafeInteger(v) && v >= 0;
// Kit skill names: lowercase words joined by hyphens, with an optional plugin prefix ("or:back"). Anything else is
// refused, unechoed, so a stray description or path never reaches the output.
const KIT_NAME = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*:)?[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A listing-cost report as { target, skills: Map(name -> bytes), bytes }. Throws InputError on bad input. */
function readReport(report, side) {
  if (!report || typeof report.target !== "string" || report.target === "") throw new InputError(`${side}: expected listing-cost --json output with "target"`);
  if (!KIT_NAME.test(report.target)) throw new InputError(`${side}.target: not a known target identifier`);
  if (!Array.isArray(report.rows)) throw new InputError(`${side}: expected listing-cost --json output with "rows"`);
  const skills = new Map();
  report.rows.forEach((r, i) => {
    const where = `${side}.rows[${i}]`;
    if (typeof r?.skill !== "string" || !KIT_NAME.test(r.skill)) throw new InputError(`${where}.skill: expected a kit skill name`);
    if (skills.has(r.skill)) throw new InputError(`${where}: ${r.skill} is listed twice`);
    if (!isBytes(r.bytes)) throw new InputError(`${where}.bytes: expected a whole number of bytes no larger than ${Number.MAX_SAFE_INTEGER}`);
    skills.set(r.skill, r.bytes);
  });
  const sum = [...skills.values()].reduce((a, b) => a + b, 0);
  if (!isBytes(sum)) throw new InputError(`${side}: the sum of its rows is larger than ${Number.MAX_SAFE_INTEGER} bytes`);
  const totals = report.totals;
  if (!isBytes(totals?.bytes)) throw new InputError(`${side}.totals.bytes: expected a whole number of bytes`);
  if (totals.bytes !== sum) throw new InputError(`${side}: total ${totals.bytes} is not the sum of its rows (${sum})`);
  if (totals.skills !== undefined && totals.skills !== skills.size) throw new InputError(`${side}: totals.skills ${totals.skills} is not the row count (${skills.size})`);
  return { target: report.target, skills, bytes: sum };
}

const changeOf = (was, now) => {
  if (was === undefined) return "added";
  if (now === undefined) return "removed";
  if (now < was) return "shortened";
  if (now > was) return "lengthened";
  return "unchanged";
};

/** Signed savings per skill for two parsed listing-cost reports of one target. Throws InputError on bad input. */
export function compare(before, after) {
  const a = readReport(before, "before");
  const b = readReport(after, "after");
  if (a.target !== b.target) throw new InputError(`before is target ${a.target} but after is target ${b.target}`);
  const names = new Set([...a.skills.keys(), ...b.skills.keys()]);
  const rows = [...names]
    .map((skill) => {
      const was = a.skills.get(skill);
      const now = b.skills.get(skill);
      const row = { skill, change: changeOf(was, now), before: was ?? 0, after: now ?? 0 };
      return { ...row, saved: row.before - row.after };
    })
    .sort((x, y) => y.saved - x.saved || x.skill.localeCompare(y.skill));
  const saved = rows.reduce((total, r) => total + r.saved, 0);
  // Each skill is one row, so the rows reconcile with the listing delta exactly; refuse to print if they ever don't.
  if (saved !== a.bytes - b.bytes) throw new Error(`rows save ${saved} bytes but the listing changed by ${a.bytes - b.bytes}`);
  return { label: LABEL, target: a.target, rows, totals: { before: a.bytes, after: b.bytes, saved } };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

/** The plain-text report: each skill's before, after, signed saving and kind of change, then the total. */
export function format(result) {
  const row = (before, after, saved, change, label) =>
    `${String(before).padStart(8)}  ${String(after).padStart(8)}  ${signed(saved).padStart(8)}  ${change.padEnd(10)} ${label}`.trimEnd();
  return [
    `Listing bytes saved per skill, target ${result.target} (before minus after; negative means it grew)`,
    `${"before".padStart(8)}  ${"after".padStart(8)}  ${"saved".padStart(8)}  ${"change".padEnd(10)} skill`,
    ...result.rows.map((r) => row(r.before, r.after, r.saved, r.change, r.skill)),
    row(result.totals.before, result.totals.after, result.totals.saved, "total", ""),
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
    process.stderr.write(`listing-savings: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
