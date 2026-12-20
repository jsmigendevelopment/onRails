#!/usr/bin/env node
// #3012 slice 1 (for #2481, #2482): compares two saved usage sections, before and after a cut, for every skill that a
// classification table keeps. Each side is the exact join usage-classification.mjs makes (same parser, same evidence
// definitions), so a side never differs from that script's own result for the same files. It reads only the three
// files it is given and changes nothing.
//   node scripts/lean/usage-pair.mjs [--json] <classification.json> <before-report.md> <after-report.md>
// Evidence per side, as in usage-classification.mjs: "observed" (invocations or file loads above zero), "zero" (in the
// count table at zero: instrumented and unused) or "missing" (not in the count table: no evidence either way).
// A change is computed only where both sides hold a count. A skill missing on either side gets no change, is named on
// the "missing evidence" line with the side it lacks, and is left out of the "compared" totals: an absent count is
// never read as zero.
// Worked example (run from the repo root; the reports come from the real counter, usage.mjs):
//   d=$(mktemp -d)
//   printf '%s\n' '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Skill","input":{"skill":"build"}},{"type":"tool_use","name":"Skill","input":{"skill":"build"}},{"type":"tool_use","name":"Read","input":{"file_path":".agents/skills/qa/SKILL.md"}}]}}' > $d/before.jsonl
//   printf '%s\n' '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Skill","input":{"skill":"build"}},{"type":"tool_use","name":"Read","input":{"file_path":".agents/skills/build/SKILL.md"}}]}}' > $d/after.jsonl
//   node scripts/lean/usage.mjs --stdout $d/before.jsonl > $d/before.md
//   node scripts/lean/usage.mjs --stdout $d/after.jsonl > $d/after.md
//   printf '%s\n' '{"rows":[{"kind":"skill","name":"build","decision":"keep","reason":"r"},{"kind":"skill","name":"qa","decision":"keep","reason":"r"},{"kind":"skill","name":"ask","decision":"keep","reason":"r"},{"kind":"skill","name":"retired","decision":"keep","reason":"r"},{"kind":"skill","name":"idea","decision":"cut","reason":"r"}]}' > $d/rows.json
//   node scripts/lean/usage-pair.mjs $d/rows.json $d/before.md $d/after.md
// prints:
//   skill build: before evidence observed, invocations 2, loads 0; after evidence observed, invocations 1, loads 1; change invocations -1, loads +1
//   skill qa: before evidence observed, invocations 0, loads 1; after evidence zero, invocations 0, loads 0; change invocations 0, loads -1
//   skill ask: before evidence zero, invocations 0, loads 0; after evidence zero, invocations 0, loads 0; change invocations 0, loads 0
//   skill retired: before evidence missing; after evidence missing; change unmeasured
//   before: skills 4, observed 2, zero 1, missing 1, invocations 2, loads 1
//   after: skills 4, observed 1, zero 2, missing 1, invocations 1, loads 1
//   compared: skills 3 of 4, invocations -1, loads 0
//   missing evidence: retired (before, after)
// Output holds skill names and counts only, never reasons or log text. Exit 0: report printed. Exit 2: bad input
// (an input not given, unreadable file, invalid JSON, a report with no usage section, an invalid or repeated skill row,
// or no kept skill to compare).
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { joinUsage, parseUsage } from "./usage-classification.mjs";

const USAGE = "usage: usage-pair.mjs [--json] <classification.json> <before-report.md> <after-report.md>";
const INPUTS = ["classification", "before report", "after report"];
const SIDES = ["before", "after"];
const EVIDENCE = ["observed", "zero", "missing"];

class InputError extends Error {}

/** usage-classification.mjs throws its own InputError class; relabel it with the input it came from. */
function labelled(label, fn) {
  try {
    return fn();
  } catch (error) {
    if (!(error instanceof InputError) && error?.constructor?.name === "InputError") throw new InputError(label ? `${label}: ${error.message.replace(/^usage report: /, "")}` : error.message);
    throw error;
  }
}

/** One side of a row: the evidence and, when the skill was counted, its counts. */
const sideOf = (row) => (row.evidence === "missing" ? { evidence: "missing" } : { evidence: row.evidence, invocations: row.invocations, loads: row.loads });

const tally = () => ({ skills: 0, observed: 0, zero: 0, missing: 0, invocations: 0, loads: 0 });

/** The pair report for a parsed classification and two parsed usage maps (parseUsage output). Kept skills only. */
export function pairUsage(classification, before, after) {
  const joined = {
    before: labelled(null, () => joinUsage(classification, before)).rows.filter((r) => r.decision === "keep"),
    after: labelled(null, () => joinUsage(classification, after)).rows.filter((r) => r.decision === "keep"),
  };
  if (joined.before.length === 0) throw new InputError("classification: no kept skill to compare");
  const totals = { before: tally(), after: tally() };
  const compared = { skills: 0, of: joined.before.length, invocations: 0, loads: 0 };
  const missing = [];
  const rows = joined.before.map((b, i) => {
    const sides = { before: sideOf(b), after: sideOf(joined.after[i]) };
    for (const s of SIDES) {
      totals[s].skills += 1;
      totals[s][sides[s].evidence] += 1;
      totals[s].invocations += sides[s].invocations ?? 0;
      totals[s].loads += sides[s].loads ?? 0;
    }
    const lacks = SIDES.filter((s) => sides[s].evidence === "missing");
    if (lacks.length > 0) {
      missing.push({ skill: b.skill, sides: lacks });
      return { skill: b.skill, ...sides, change: null };
    }
    const change = { invocations: sides.after.invocations - sides.before.invocations, loads: sides.after.loads - sides.before.loads };
    compared.skills += 1;
    compared.invocations += change.invocations;
    compared.loads += change.loads;
    return { skill: b.skill, ...sides, change };
  });
  return { rows, before: totals.before, after: totals.after, compared, missing };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));
const sideText = (s) => (s.evidence === "missing" ? "evidence missing" : `evidence ${s.evidence}, invocations ${s.invocations}, loads ${s.loads}`);
const tallyText = (t) => `skills ${t.skills}, ${EVIDENCE.map((e) => `${e} ${t[e]}`).join(", ")}, invocations ${t.invocations}, loads ${t.loads}`;

/** Plain-text report: skill names and counts only. */
export function format(report) {
  const lines = report.rows.map((r) => {
    const change = r.change ? `invocations ${signed(r.change.invocations)}, loads ${signed(r.change.loads)}` : "unmeasured";
    return `skill ${r.skill}: before ${sideText(r.before)}; after ${sideText(r.after)}; change ${change}`;
  });
  for (const s of SIDES) lines.push(`${s}: ${tallyText(report[s])}`);
  const c = report.compared;
  lines.push(`compared: skills ${c.skills} of ${c.of}, invocations ${signed(c.invocations)}, loads ${signed(c.loads)}`);
  const gaps = report.missing.map((m) => `${m.skill} (${m.sides.join(", ")})`);
  lines.push(`missing evidence: ${gaps.length > 0 ? gaps.join(", ") : "none"}`);
  return `${lines.join("\n")}\n`;
}

function read(file, label) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") throw new InputError(`${label}: file not found`);
    throw error;
  }
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length > INPUTS.length || files.some((f) => f.startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (files.length < INPUTS.length) {
    process.stderr.write(`usage-pair: missing input: ${INPUTS.slice(files.length).join(", ")}\n${USAGE}\n`);
    return 2;
  }
  try {
    let classification;
    try {
      classification = JSON.parse(read(files[0], INPUTS[0]));
    } catch (error) {
      if (error instanceof SyntaxError) throw new InputError(`${INPUTS[0]}: input is not valid JSON`);
      throw error;
    }
    const before = labelled(INPUTS[1], () => parseUsage(read(files[1], INPUTS[1])));
    const after = labelled(INPUTS[2], () => parseUsage(read(files[2], INPUTS[2])));
    const report = pairUsage(classification, before, after);
    process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    process.stderr.write(`usage-pair: ${error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
