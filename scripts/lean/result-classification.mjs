#!/usr/bin/env node
// #3101 slice 2 (M1 result): reads one saved inventory and one saved classification table and shows which kit items
// still lack a recorded disposition (keep, enforce or cut). It reuses classification-coverage.mjs's checkCoverage as is
// and splits its gaps in two: an item still in the kit with no row is "missing"; a row whose item is no longer in the
// kit is "retired". Totals are given per kind (skills, rules, sections) and overall. An empty inventory is unmeasured,
// never complete. It only reads the two files it is given: no network, no git, no writes.
//   node scripts/lean/result-classification.mjs [--json] <inventory.json> <classification.json>
// Example (run from the repo root):
//   echo '{"items":[{"kind":"skill","name":"build"},{"kind":"rule","name":"1"}]}' > /tmp/inv.json
//   echo '{"rows":[{"kind":"skill","name":"build","decision":"keep","reason":"core"},{"kind":"skill","name":"old","decision":"cut","reason":"gone"}]}' > /tmp/rows.json
//   node scripts/lean/result-classification.mjs --json /tmp/inv.json /tmp/rows.json   # exit 1: missing rule:1, retired skill:old
// Input formats are classification-coverage.mjs's. Output holds kit item names (kind:name) and counts only: never
// reasons, file paths or other row text. Exit 0: every kit item has exactly one valid disposition and nothing is
// retired. Exit 1: the report printed, with gaps or an empty inventory. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InputError, checkCoverage } from "./classification-coverage.mjs";

const USAGE = "usage: result-classification.mjs [--json] <inventory.json> <classification.json>";
/** Kinds in report order, with the plural used as the totals key. */
export const KINDS = [["skill", "skills"], ["rule", "rules"], ["section", "sections"]];

const kindOf = (key) => key.slice(0, key.indexOf(":"));
const zero = () => ({ items: 0, classified: 0, missing: 0, retired: 0 });

/** The disposition summary for parsed inventory and classification objects. Throws InputError on bad input. */
export function summarize(inventory, classification) {
  const coverage = checkCoverage(inventory, classification);
  const missing = coverage.missing;
  const retired = [...new Set(coverage.unmatched.map((u) => u.item))];
  const byKind = Object.fromEntries(KINDS.map(([, plural]) => [plural, zero()]));
  const plural = Object.fromEntries(KINDS);
  const bump = (key, field) => { byKind[plural[kindOf(key)]][field] += 1; };
  for (const item of inventory.items) bump(`${item.kind}:${item.name}`, "items");
  for (const key of missing) bump(key, "missing");
  for (const key of retired) bump(key, "retired");
  for (const totals of Object.values(byKind)) totals.classified = totals.items - totals.missing;
  const total = zero();
  for (const totals of Object.values(byKind)) for (const field of Object.keys(total)) total[field] += totals[field];
  const { repeated, invalid } = coverage.counts;
  const status = total.items === 0 ? "unmeasured" : missing.length === 0 && retired.length === 0 && repeated === 0 && invalid === 0 ? "complete" : "gaps";
  return { status, total: { ...total, repeated, invalid }, byKind, missing, retired };
}

/** Plain-text report: counts and kit item names only. */
export function format(result) {
  const t = result.total;
  const lines = [`items ${t.items}, classified ${t.classified}, missing ${t.missing}, retired ${t.retired}, repeated ${t.repeated}, invalid ${t.invalid}`];
  for (const [kind, k] of Object.entries(result.byKind)) lines.push(`${kind}: items ${k.items}, classified ${k.classified}, missing ${k.missing}, retired ${k.retired}`);
  for (const key of result.missing) lines.push(`missing: ${key}`);
  for (const key of result.retired) lines.push(`retired: ${key}`);
  lines.push({
    complete: "complete: every kit item has exactly one recorded disposition",
    gaps: "gaps: some kit items lack a recorded disposition, or rows name items no longer in the kit",
    unmeasured: "unmeasured: the inventory lists no items",
  }[result.status]);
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
    const result = summarize(inventory, classification);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.status === "complete" ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`result-classification: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
