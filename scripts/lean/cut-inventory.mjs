#!/usr/bin/env node
// #3009 slice 2 (for #2481 and #2482): compares a classification (table-rows.mjs or any classification-coverage.mjs
// rows file) with an inventory (inventory.mjs) and shows which cut items have left what startup loads and which are
// still there. Keep and enforce rows that the inventory lacks are listed apart, never counted as completed cuts.
// A kind the inventory holds no items of can't show that anything left, so its rows are missing evidence, not done.
// It reads the two files it is given: no network, no git, no other files. Output holds identifiers and counts only.
//   node scripts/lean/cut-inventory.mjs [--json] <classification.json> <inventory.json>
// Example (run from the repo root, with /tmp/rows.json from table-rows.mjs):
//   node scripts/lean/inventory.mjs --out /tmp/inv.json
//   node scripts/lean/cut-inventory.mjs /tmp/rows.json /tmp/inv.json
// Exit 0: every row compared. Exit 1: missing evidence (an absent file, or a kind with no inventory items).
// Exit 2: bad arguments or input that isn't valid JSON of the expected shape.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InputError, identity } from "./classification-coverage.mjs";

const USAGE = "usage: cut-inventory.mjs [--json] <classification.json> <inventory.json>";
const DECISIONS = ["keep", "enforce", "cut"];

function list(input, field, where) {
  if (!input || !Array.isArray(input[field])) throw new InputError(`${where}: expected { "${field}": [] }`);
  return input[field];
}

/** The comparison for parsed classification and inventory objects; an absent one (undefined) is missing evidence. */
export function cutInventory(classification, inventory) {
  const missing = [];
  if (classification === undefined) missing.push("classification: no classification rows were supplied");
  if (inventory === undefined) missing.push("inventory: no inventory was supplied");
  const result = { cuts: { left: [], remaining: [] }, absent: [], unobserved: [], missing };
  if (missing.length) return { ...result, counts: counts(result), ok: false };

  const present = new Set(list(inventory, "items", "inventory").map((item, i) => identity(item, `inventory.items[${i}]`)));
  const kinds = new Set(list(inventory, "items", "inventory").map((item) => item.kind));
  const unobservedKinds = new Set();
  list(classification, "rows", "classification").forEach((row, i) => {
    const key = identity(row, `classification.rows[${i}]`);
    if (!DECISIONS.includes(row.decision)) throw new InputError(`classification.rows[${i}].decision: expected ${DECISIONS.join(", ")}`);
    if (!kinds.has(row.kind)) {
      unobservedKinds.add(row.kind);
      result.unobserved.push({ item: key, decision: row.decision });
    } else if (row.decision === "cut") result.cuts[present.has(key) ? "remaining" : "left"].push(key);
    else if (!present.has(key)) result.absent.push({ item: key, decision: row.decision });
  });
  for (const kind of unobservedKinds) missing.push(`inventory: no ${kind} items, so ${kind} rows can't be compared`);
  return { ...result, counts: counts(result), ok: missing.length === 0 };
}

function counts(r) {
  return {
    cut: r.cuts.left.length + r.cuts.remaining.length,
    left: r.cuts.left.length,
    remaining: r.cuts.remaining.length,
    absent: r.absent.length,
    unobserved: r.unobserved.length,
  };
}

/** Plain-text report: counts and identifiers only. */
export function format(result) {
  const c = result.counts;
  const lines = [`cut ${c.cut}: left startup ${c.left}, still loaded ${c.remaining}; keep or enforce rows absent ${c.absent}; not compared ${c.unobserved}`];
  for (const item of result.cuts.left) lines.push(`left: ${item}`);
  for (const item of result.cuts.remaining) lines.push(`still loaded: ${item}`);
  for (const a of result.absent) lines.push(`absent ${a.decision} row: ${a.item}`);
  for (const m of result.missing) lines.push(`missing evidence: ${m}`);
  lines.push(result.ok ? "ok: every row compared with the inventory" : "not ok: evidence is missing, so the comparison is incomplete");
  return `${lines.join("\n")}\n`;
}

const load = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined);

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 2 || files.some((f) => f.startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = cutInventory(...files.map(load));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.ok ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError)) throw error;
    process.stderr.write(`cut-inventory: ${error instanceof SyntaxError ? "input is not valid JSON" : error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
