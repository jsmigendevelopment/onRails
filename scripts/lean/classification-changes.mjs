#!/usr/bin/env node
// #2666 (for #2481, #2482): compares two lean-core classification tables and counts what changed between them:
// moves between keep, enforce and cut, unchanged items, and items added or removed. It only reads the two files it is
// given: no network, no logs, no other files. It never infers a classification: a table with a missing or invalid
// decision, or an item classified twice, is bad input (exit 2), checked by classification-coverage.mjs.
//   node scripts/lean/classification-changes.mjs [--json] <before.json> <after.json>
// Example (run from the repo root):
//   echo '{"rows":[{"kind":"skill","name":"build","decision":"keep","reason":"r"},{"kind":"rule","name":"build","decision":"enforce","reason":"r"}]}' > /tmp/before.json
//   echo '{"rows":[{"kind":"skill","name":"build","decision":"cut","reason":"r"},{"kind":"rule","name":"build","decision":"enforce","reason":"r"},{"kind":"section","name":"Code","decision":"keep","reason":"r"}]}' > /tmp/after.json
//   node scripts/lean/classification-changes.mjs /tmp/before.json /tmp/after.json   # moved 1, unchanged 1, added 1
// Both tables: { "rows": [ { "kind": "skill" | "section" | "rule", "name": ..., "decision": "keep" | "enforce" | "cut", "reason": ... } ] }
// Rows match by kind and name together. Output holds counts and item identifiers (kind:name) only, never reasons.
// Exit 0: the report was produced. Exit 2: bad input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InputError, checkCoverage, identity } from "./classification-coverage.mjs";

const USAGE = "usage: classification-changes.mjs [--json] <before.json> <after.json>";

/** Map of kind:name to decision for one table. Throws InputError unless every row is valid and classified once. */
function decisions(table, name) {
  if (!table || !Array.isArray(table.rows)) throw new InputError(`${name}: expected { "rows": [] }`);
  const keys = table.rows.map((row, i) => identity(row, `${name}.rows[${i}]`));
  const items = [...new Set(keys)].map((key) => {
    const at = key.indexOf(":");
    return { kind: key.slice(0, at), name: key.slice(at + 1) };
  });
  const coverage = checkCoverage({ items }, table);
  const problems = [
    ...coverage.repeated.map((r) => `${r.item} is classified more than once (rows ${r.rows.join(", ")})`),
    ...coverage.invalid.map((r) => `row ${r.row} ${r.item}: ${r.problem}`),
  ];
  if (problems.length > 0) throw new InputError(`${name}: ${problems.join("; ")}`);
  return new Map(table.rows.map((row, i) => [keys[i], row.decision]));
}

/** The change report for parsed before and after tables. Throws InputError on bad input. */
export function compareClassifications(before, after) {
  const was = decisions(before, "before");
  const now = decisions(after, "after");
  const moved = [];
  const added = [];
  const removed = [];
  let unchanged = 0;
  for (const [item, decision] of now) {
    if (!was.has(item)) added.push({ item, decision });
    else if (was.get(item) === decision) unchanged += 1;
    else moved.push({ item, from: was.get(item), to: decision });
  }
  for (const [item, decision] of was) if (!now.has(item)) removed.push({ item, decision });
  const transitions = {};
  for (const m of moved) transitions[`${m.from}->${m.to}`] = (transitions[`${m.from}->${m.to}`] ?? 0) + 1;
  const byItem = (a, b) => (a.item < b.item ? -1 : a.item > b.item ? 1 : 0);
  return {
    counts: { before: was.size, after: now.size, moved: moved.length, unchanged, added: added.length, removed: removed.length },
    transitions: Object.fromEntries(Object.entries(transitions).sort(([a], [b]) => (a < b ? -1 : 1))),
    moved: moved.sort(byItem),
    added: added.sort(byItem),
    removed: removed.sort(byItem),
  };
}

/** Plain-text report: counts and identifiers only. */
export function format(result) {
  const c = result.counts;
  const lines = [`before ${c.before}, after ${c.after}, moved ${c.moved}, unchanged ${c.unchanged}, added ${c.added}, removed ${c.removed}`];
  for (const [pair, n] of Object.entries(result.transitions)) lines.push(`transition ${pair.replace("->", " -> ")}: ${n}`);
  for (const m of result.moved) lines.push(`moved: ${m.item} ${m.from} -> ${m.to}`);
  for (const a of result.added) lines.push(`added: ${a.item} (${a.decision})`);
  for (const r of result.removed) lines.push(`removed: ${r.item} (was ${r.decision})`);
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
    const result = compareClassifications(before, after);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`classification-changes: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
