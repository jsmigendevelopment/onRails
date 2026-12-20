#!/usr/bin/env node
// #3009 slice 1 (for #2481 and #2482): turns the classification table in docs/lean-core.md into the rows input that
// classification-coverage.mjs reads, so the M1 checks use the recorded table instead of a retyped copy. Kind, name,
// decision and reason are kept as written. A rule row's name becomes its original number from the baseline AGENTS.md
// the table was made on (the "N. **Name**" labels in its standing rules section, gaps kept), never its position in
// the table or the current file. A rule the baseline doesn't name is missing evidence: it is reported, never guessed.
// Only the table under "## Classification (#2481)" is read; other tables in the file are ignored.
// It reads the two files it is given: no network, no git, no other files.
//   node scripts/lean/table-rows.mjs [--json] [--out <rows.json>] <lean-core.md> <baseline-AGENTS.md>
// Example (run from the repo root; 81470129 is the commit the table names):
//   git worktree add --detach /tmp/lean-base 81470129
//   node scripts/lean/table-rows.mjs --out /tmp/rows.json docs/lean-core.md /tmp/lean-base/AGENTS.md
//   node scripts/lean/inventory.mjs --root /tmp/lean-base --out /tmp/inv.json
//   node scripts/lean/classification-coverage.mjs /tmp/inv.json /tmp/rows.json   # exit 0: 57 items, 57 rows
// Output: { "rows": [ { kind, name, decision, reason } ], "counts": {...}, "missing": [...], "ok": bool }.
// The plain report holds counts and identifiers only, never reasons. Exit 0: every row converted. Exit 1: missing
// evidence (no table, no baseline rules, or a rule the baseline doesn't name). Exit 2: bad arguments or unreadable file.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InputError, identity } from "./classification-coverage.mjs";
import { RULES_SECTION } from "./inventory.mjs";
import { closesFence, openFence } from "./section-bytes.mjs";

const USAGE = "usage: table-rows.mjs [--json] [--out <rows.json>] <lean-core.md> <baseline-AGENTS.md>";
/** The lean-core.md heading whose table holds the classification. */
export const TABLE_SECTION = "Classification (#2481)";
const HEADER = ["Kind", "Item", "Group", "Reason"];
const DECISIONS = ["keep", "enforce", "cut"];

/** A rule's name as the table and the baseline both spell it: trimmed, without a closing "." or ":". */
export const ruleKey = (name) => name.trim().replace(/[.:]$/, "").trim();

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

/** The lines under `## <title>` up to the next `## ` heading, outside code fences; null when the heading is absent. */
function sectionLines(text, title) {
  let fence = null;
  let inside = false;
  let found = false;
  const lines = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const wasFenced = fence !== null;
    if (fence) {
      if (closesFence(line, fence)) fence = null;
    } else fence = openFence(line);
    const heading = !wasFenced && !fence && /^## +(.+?)\s*$/.exec(line);
    if (heading) {
      inside = heading[1] === title;
      found ||= inside;
      continue;
    }
    if (inside && !wasFenced && !fence) lines.push(line);
  }
  return found ? lines : null;
}

/** The first table in `lines` whose header starts Kind | Item | Group | Reason, as cell arrays; [] when none. */
function classificationTable(lines) {
  const at = lines.findIndex((l) => l.trim().startsWith("|") && HEADER.every((h, i) => cells(l)[i] === h));
  if (at === -1) return [];
  const body = [];
  for (const line of lines.slice(at + 2)) {
    if (!line.trim().startsWith("|")) break;
    body.push(cells(line));
  }
  return body;
}

/** The baseline's standing rules as a Map of rule name to its original number, from its "N. **Name**" labels. */
export function baselineRules(text) {
  const numbers = new Map();
  for (const line of sectionLines(text, RULES_SECTION) ?? []) {
    const m = /^(\d+)\. \*\*(.+?)\*\*/.exec(line);
    if (m && !numbers.has(ruleKey(m[2]))) numbers.set(ruleKey(m[2]), m[1]);
  }
  return numbers;
}

/** The rows input for the table in `tableText`, rule names replaced by their numbers in `baselineText`. */
export function tableRows(tableText, baselineText) {
  const missing = [];
  const lines = sectionLines(tableText, TABLE_SECTION);
  if (lines === null) missing.push(`table: no "## ${TABLE_SECTION}" section in the lean-core file`);
  const table = lines === null ? [] : classificationTable(lines);
  if (lines !== null && table.length === 0) missing.push(`table: no ${HEADER.join(" | ")} table under "## ${TABLE_SECTION}"`);
  const numbers = baselineRules(baselineText ?? "");
  const hasRules = table.some((c) => c[0] === "rule");
  if (hasRules && numbers.size === 0) missing.push(`baseline: no numbered rules under "## ${RULES_SECTION}" in the baseline file`);
  const rows = [];
  table.forEach((c, i) => {
    const [kind, name, decision, reason] = c;
    if (kind !== "rule") {
      rows.push({ kind, name, decision, reason });
      return;
    }
    const number = numbers.get(ruleKey(name));
    if (number === undefined) {
      if (numbers.size > 0) missing.push(`baseline: rule "${ruleKey(name)}" (table row ${i + 1}) has no number in the baseline`);
      return;
    }
    rows.push({ kind, name: number, decision, reason });
  });
  rows.forEach((row, i) => identity(row, `rows[${i}]`)); // the shape classification-coverage.mjs accepts
  const counts = { rows: rows.length };
  for (const kind of ["skill", "section", "rule"]) counts[kind] = rows.filter((r) => r.kind === kind).length;
  for (const d of DECISIONS) counts[d] = rows.filter((r) => r.decision === d).length;
  return { rows, counts, missing, ok: missing.length === 0 };
}

/** Plain-text report: counts and identifiers only, never reasons. */
export function format(result) {
  const c = result.counts;
  const lines = [
    `rows ${c.rows}: skill ${c.skill}, section ${c.section}, rule ${c.rule}; keep ${c.keep}, enforce ${c.enforce}, cut ${c.cut}`,
    `rules: ${result.rows.filter((r) => r.kind === "rule").map((r) => r.name).join(", ") || "none"}`,
    ...result.missing.map((m) => `missing evidence: ${m}`),
    result.ok ? "ok: every table row converted" : "not ok: evidence is missing, so the rows are incomplete",
  ];
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  let json = false;
  let out = null;
  const files = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--out" && argv[i + 1]) out = argv[++i];
    else if (argv[i].startsWith("-")) files.push(null);
    else files.push(argv[i]);
  }
  if (files.length !== 2 || files.includes(null)) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const [table, baseline] = files.map((f) => readFileSync(f, "utf8"));
    const result = tableRows(table, baseline);
    if (out) writeFileSync(out, `${JSON.stringify({ rows: result.rows }, null, 2)}\n`);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.ok ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && error?.code !== "ENOENT") throw error;
    process.stderr.write(`table-rows: ${error.code === "ENOENT" ? "input file not found" : error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
