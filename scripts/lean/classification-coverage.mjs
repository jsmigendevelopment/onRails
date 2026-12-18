#!/usr/bin/env node
// #2515 (for #2481): checks that a proposed lean-core classification table accounts for every inventory item exactly
// once. It only reads the two files it is given: no network, no logs, no other files, and it decides nothing.
//   node scripts/lean/classification-coverage.mjs [--json] <inventory.json> <classification.json>
// Example (run from the repo root):
//   echo '{"items":[{"kind":"skill","name":"build"},{"kind":"rule","name":"1"}]}' > /tmp/inv.json
//   echo '{"rows":[{"kind":"skill","name":"build","decision":"keep","reason":"core loop"}]}' > /tmp/rows.json
//   node scripts/lean/classification-coverage.mjs /tmp/inv.json /tmp/rows.json   # exit 1: missing rule:1
// Inventory:      { "items": [ { "kind": "skill" | "section" | "rule", "name": "<name>" } ] }
// Classification: { "rows": [ { "kind": ..., "name": ..., "decision": "keep" | "enforce" | "cut", "reason": "<why>" } ] }
// Items match rows by kind and name together, so a skill and a section with the same name stay distinct.
// Output holds counts and item identifiers (kind:name) only, never reasons. Exit 0: every item is classified exactly
// once by a valid row. Exit 1: missing items, repeated classifications, unmatched or invalid rows. Exit 2: bad input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: classification-coverage.mjs [--json] <inventory.json> <classification.json>";
const KINDS = ["skill", "section", "rule"];
const DECISIONS = ["keep", "enforce", "cut"];

export class InputError extends Error {}

const id = (kind, name) => `${kind}:${name}`;
const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";

/** Kind and name of an item or row; throws InputError when either can't identify it. */
export function identity(entry, where) {
  if (!entry || typeof entry !== "object") throw new InputError(`${where}: expected an object`);
  if (!KINDS.includes(entry.kind)) throw new InputError(`${where}.kind: expected ${KINDS.join(", ")}`);
  if (!nonEmpty(entry.name)) throw new InputError(`${where}.name: expected a nonempty string`);
  return id(entry.kind, entry.name);
}

function list(input, field, file) {
  if (!input || !Array.isArray(input[field])) throw new InputError(`${file}: expected { "${field}": [] }`);
  return input[field];
}

/** Why a row is invalid, or null. Exactly one decision of keep, enforce or cut, and a nonempty reason. */
function invalid(row) {
  const problems = [];
  if (!DECISIONS.includes(row.decision)) problems.push(`decision must be exactly one of ${DECISIONS.join(", ")}`);
  if (!nonEmpty(row.reason)) problems.push("reason must be nonempty");
  return problems.length === 0 ? null : problems.join("; ");
}

/** The coverage report for parsed inventory and classification objects. Throws InputError on bad input. */
export function checkCoverage(inventory, classification) {
  const items = new Set();
  list(inventory, "items", "inventory").forEach((item, i) => {
    const key = identity(item, `inventory.items[${i}]`);
    if (items.has(key)) throw new InputError(`inventory.items[${i}]: ${key} is listed twice`);
    items.add(key);
  });
  const rowsFor = new Map();
  const unmatched = [];
  const invalidRows = [];
  const rows = list(classification, "rows", "classification");
  rows.forEach((row, i) => {
    const key = identity(row, `classification.rows[${i}]`);
    const why = invalid(row);
    if (why) invalidRows.push({ row: i, item: key, problem: why });
    if (!items.has(key)) unmatched.push({ row: i, item: key });
    else rowsFor.set(key, [...(rowsFor.get(key) ?? []), i]);
  });
  const missing = [...items].filter((key) => !rowsFor.has(key));
  const repeated = [...rowsFor].filter(([, at]) => at.length > 1).map(([item, at]) => ({ item, rows: at }));
  const ok = missing.length === 0 && repeated.length === 0 && unmatched.length === 0 && invalidRows.length === 0;
  return {
    ok,
    counts: { items: items.size, rows: rows.length, classified: rowsFor.size, missing: missing.length, repeated: repeated.length, unmatched: unmatched.length, invalid: invalidRows.length },
    missing,
    repeated,
    unmatched,
    invalid: invalidRows,
  };
}

/** Plain-text report: counts and identifiers only. */
export function format(result) {
  const c = result.counts;
  const lines = [`items ${c.items}, rows ${c.rows}, classified ${c.classified}, missing ${c.missing}, repeated ${c.repeated}, unmatched ${c.unmatched}, invalid ${c.invalid}`];
  for (const item of result.missing) lines.push(`missing: ${item}`);
  for (const r of result.repeated) lines.push(`repeated: ${r.item} (rows ${r.rows.join(", ")})`);
  for (const r of result.unmatched) lines.push(`unmatched: row ${r.row} ${r.item}`);
  for (const r of result.invalid) lines.push(`invalid: row ${r.row} ${r.item}: ${r.problem}`);
  lines.push(result.ok ? "ok: every item is classified exactly once" : "not ok: the table does not account for every item exactly once");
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
    const [inventory, classification] = files.map((f) => JSON.parse(readFileSync(f, "utf8")));
    const result = checkCoverage(inventory, classification);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.ok ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`classification-coverage: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
