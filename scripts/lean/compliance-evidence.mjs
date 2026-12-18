#!/usr/bin/env node
// #2663 (for #2481, #2482): turns two saved usage.mjs reports into the evidence file evidence-coverage.mjs reads,
// through an explicit item-to-check mapping. It only reads the three files it is given: no network, no logs, no other
// files, and it decides nothing.
//   node scripts/lean/compliance-evidence.mjs <before-report.md> <after-report.md> <mapping.json>
// Reports: usage sections as compliance-window.mjs reads them. Mapping: { "mapping": [ { "kind": "rule", "name": "4",
// "check": "<usage.mjs rule>" } ] }, one entry per classification item that a usage.mjs check measures.
// Each mapped item gets the check's held, broke and unknown counts for both periods, unknowns carried as they are; a
// check missing from a report counts zero there. An item with no mapping gets no evidence, so evidence-coverage.mjs
// lists it as a gap. Output: { "evidence": [...] } as JSON, holding kit identifiers (kind, name, check) and counts only.
// Exit 2: bad arguments or input.
// Example (run from the repo root, with two saved reports and a mapping):
//   node scripts/lean/compliance-evidence.mjs before.md after.md mapping.json > /tmp/evidence.json
//   node scripts/lean/evidence-coverage.mjs rows.json /tmp/evidence.json   # compared and gap rows, exit 1 on a gap
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseRules } from "./compliance-window.mjs";
import { RULES } from "./usage.mjs";

const USAGE = "usage: compliance-evidence.mjs <before-report.md> <after-report.md> <mapping.json>";
const KINDS = ["skill", "section", "rule"];
const ZERO = { held: 0, broke: 0, unknown: 0 };

class InputError extends Error {}

const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";

/** The mapping entries, checked; an item mapped twice or a check usage.mjs doesn't measure is refused by index. */
function mappingOf(input) {
  if (!input || !Array.isArray(input.mapping)) throw new InputError('mapping: expected { "mapping": [] }');
  const seen = new Map();
  return input.mapping.map((entry, i) => {
    const where = `mapping.mapping[${i}]`;
    if (!entry || typeof entry !== "object") throw new InputError(`${where}: expected an object`);
    if (!KINDS.includes(entry.kind)) throw new InputError(`${where}.kind: expected ${KINDS.join(", ")}`);
    if (!nonEmpty(entry.name)) throw new InputError(`${where}.name: expected a nonempty string`);
    if (!RULES.includes(entry.check)) throw new InputError(`${where}.check: expected one of ${RULES.join(", ")}`);
    const key = `${entry.kind}:${entry.name}`;
    if (seen.has(key)) throw new InputError(`${where}: repeats mapping.mapping[${seen.get(key)}]; map each item once`);
    seen.set(key, i);
    return { kind: entry.kind, name: entry.name, check: entry.check };
  });
}

/** A report's rule counts; compliance-window.mjs's refusal (it names a window and a rule at most) becomes ours. */
function rulesOf(report, where) {
  try {
    return parseRules(report, where);
  } catch (error) {
    throw new InputError(error.message);
  }
}

/** The evidence object for two report texts and a parsed mapping. Throws InputError on bad input. */
export function buildEvidence(beforeReport, afterReport, mapping) {
  const before = rulesOf(beforeReport, "before");
  const after = rulesOf(afterReport, "after");
  const evidence = mappingOf(mapping).map((m) => ({
    ...m,
    before: { ...(before.get(m.check) ?? ZERO) },
    after: { ...(after.get(m.check) ?? ZERO) },
  }));
  return { evidence };
}

function main(argv) {
  if (argv.length !== 3 || argv.some((f) => f.startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const [beforeReport, afterReport, mappingText] = argv.map((f) => readFileSync(f, "utf8"));
    const result = buildEvidence(beforeReport, afterReport, JSON.parse(mappingText));
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a file or field path, never the input's values.
    const reason = error instanceof SyntaxError ? "mapping is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`compliance-evidence: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
