#!/usr/bin/env node
// #2544 (for #2481, #2482): lists the enforce rows of a lean-core classification that lack a measured comparison.
// It only reads the two files it is given: no network, no logs, no other files. Evidence is data: no field of it is
// ever run, followed or printed, and it decides nothing.
//   node scripts/lean/evidence-coverage.mjs [--json] <classification.json> <evidence.json>
// Classification: the table classification-coverage.mjs checks ({ "rows": [ { kind, name, decision, reason } ] }).
// Evidence:       { "evidence": [ { "kind": "rule", "name": "4", "check": "<usage.mjs rule>",
//                                   "before": { "held": 3, "broke": 1, "unknown": 0 }, "after": { ... } } ] }
// Evidence matches an enforce row by kind and name together (kind:name, as in classification-coverage.mjs). A row has a
// comparison when its evidence names a check that usage.mjs measures and both periods hold an observed outcome (held or
// broke). Unknown counts are kept apart and never count as observed. Keep and cut rows need no evidence.
// Output holds counts, kit row identifiers (kind:name) and usage.mjs check names only: never evidence names that match
// no enforce row, unknown check names or other evidence fields. Exit 0: every enforce row has a comparison.
// Exit 1: some don't (the gap list). Exit 2: bad input.
// Example (run from the repo root):
//   echo '{"rows":[{"kind":"rule","name":"4","decision":"enforce","reason":"r"},{"kind":"rule","name":"6","decision":"enforce","reason":"r"}]}' > /tmp/rows.json
//   echo '{"evidence":[{"kind":"rule","name":"4","check":"issue-read-via-trust","before":{"held":2,"broke":1},"after":{"held":3,"broke":0}},{"kind":"rule","name":"6","check":"background-via-registry","before":{"held":1},"after":{"unknown":4}}]}' > /tmp/evidence.json
//   node scripts/lean/evidence-coverage.mjs /tmp/rows.json /tmp/evidence.json   # exit 1: gap rule:6
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { RULES } from "./usage.mjs";

const USAGE = "usage: evidence-coverage.mjs [--json] <classification.json> <evidence.json>";
const KINDS = ["skill", "section", "rule"];
const OUTCOMES = ["held", "broke", "unknown"];
const PERIODS = ["before", "after"];

class InputError extends Error {}

const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";

/** kind:name of a row or evidence entry; throws InputError when either can't identify it. */
function identity(entry, where) {
  if (!entry || typeof entry !== "object") throw new InputError(`${where}: expected an object`);
  if (!KINDS.includes(entry.kind)) throw new InputError(`${where}.kind: expected ${KINDS.join(", ")}`);
  if (!nonEmpty(entry.name)) throw new InputError(`${where}.name: expected a nonempty string`);
  return `${entry.kind}:${entry.name}`;
}

function list(input, field, file) {
  if (!input || !Array.isArray(input[field])) throw new InputError(`${file}: expected { "${field}": [] }`);
  return input[field];
}

/** Held, broke and unknown counts of one period; a missing period or count is zero. */
function sample(value, where) {
  if (value === undefined) return { held: 0, broke: 0, unknown: 0 };
  if (!value || typeof value !== "object") throw new InputError(`${where}: expected { held, broke, unknown }`);
  return Object.fromEntries(OUTCOMES.map((o) => {
    const n = value[o] ?? 0;
    if (!Number.isInteger(n) || n < 0) throw new InputError(`${where}.${o}: expected a count`);
    return [o, n];
  }));
}

/** Enforce rows by identity, in table order. */
function enforceRows(classification) {
  const rows = new Map();
  list(classification, "rows", "classification").forEach((row, i) => {
    const key = identity(row, `classification.rows[${i}]`);
    if (row.decision === "enforce") rows.set(key, i);
  });
  return rows;
}

/** Evidence by identity; an identity supplied twice is refused by index, so its counts can't add up twice. */
function evidenceByItem(evidence) {
  const byItem = new Map();
  list(evidence, "evidence", "evidence").forEach((entry, i) => {
    const where = `evidence.evidence[${i}]`;
    const key = identity(entry, where);
    if (byItem.has(key)) throw new InputError(`${where}: repeats evidence.evidence[${byItem.get(key).at}]; supply each item once`);
    const check = nonEmpty(entry.check) ? entry.check : null;
    byItem.set(key, { at: i, check, before: sample(entry.before, `${where}.before`), after: sample(entry.after, `${where}.after`) });
  });
  return byItem;
}

const observed = (s) => s.held + s.broke > 0;

/** Why an enforce row has no comparison, or null when it has one. */
function gapReason(found) {
  if (!found) return "no evidence";
  if (found.check === null) return "no check named";
  if (!RULES.includes(found.check)) return "check not measured by usage.mjs";
  const missing = PERIODS.filter((p) => !observed(found[p]));
  return missing.length === 0 ? null : `no observed outcome ${missing.join(" or ")}`;
}

/** The coverage report for parsed classification and evidence objects. Throws InputError on bad input. */
export function checkEvidence(classification, evidence) {
  const rows = enforceRows(classification);
  const byItem = evidenceByItem(evidence);
  const totals = Object.fromEntries(PERIODS.map((p) => [p, { held: 0, broke: 0, unknown: 0 }]));
  const compared = [];
  const gaps = [];
  let named = 0;
  let measured = 0;
  for (const item of rows.keys()) {
    const found = byItem.get(item);
    if (found?.check) named += 1;
    if (found && RULES.includes(found.check)) measured += 1;
    if (found) for (const p of PERIODS) for (const o of OUTCOMES) totals[p][o] += found[p][o];
    const reason = gapReason(found);
    if (reason) gaps.push({ item, reason });
    else compared.push({ item, check: found.check });
  }
  const unmatched = [...byItem.keys()].filter((key) => !rows.has(key)).length;
  return {
    ok: gaps.length === 0,
    counts: { enforce: rows.size, withEvidence: rows.size - gaps.filter((g) => g.reason === "no evidence").length, checksNamed: named, checksMeasured: measured, compared: compared.length, gaps: gaps.length, unmatchedEvidence: unmatched },
    observed: totals,
    compared,
    gaps,
  };
}

/** Plain-text report: counts, row identifiers and usage.mjs check names only. */
export function format(result) {
  const c = result.counts;
  const lines = [
    `enforce rows ${c.enforce}, with evidence ${c.withEvidence}, checks named ${c.checksNamed}, checks measured ${c.checksMeasured}, compared ${c.compared}, gaps ${c.gaps}, unmatched evidence ${c.unmatchedEvidence}`,
  ];
  for (const p of PERIODS) {
    const s = result.observed[p];
    lines.push(`${p}: held ${s.held}, broke ${s.broke}, unknown ${s.unknown} (unknown is not observed)`);
  }
  for (const r of result.compared) lines.push(`compared: ${r.item} (${r.check})`);
  for (const g of result.gaps) lines.push(`gap: ${g.item}: ${g.reason}`);
  lines.push(result.ok ? "ok: every enforce row has a measured comparison" : "not ok: some enforce rows have no measured comparison");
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
    const [classification, evidence] = files.map((f) => JSON.parse(readFileSync(f, "utf8")));
    const result = checkEvidence(classification, evidence);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.ok ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`evidence-coverage: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
