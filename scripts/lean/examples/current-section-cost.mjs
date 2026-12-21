#!/usr/bin/env node
// #3811 slice 3 (for #2481): each host's instruction bytes grouped by section decision twice, through the existing
// decision-sections.mjs reader: once with the original table's rows (table-rows.mjs, which stops at the table's
// first blank line) and once with those rows plus the section rows of the current supplement: any later table with
// the same Kind | Item | Group | Reason columns under "## Classification (#2481)". A supplement row names a section by
// its current heading and wins over an original row for the same section. Rule rows add no bytes (decision-sections),
// so only supplement section rows are taken. The report shows how many bytes moved out of the unclassified group on
// each host, where they went, and that each host's total is unchanged. No supplement table is missing evidence.
// Read-only: the two files it is given and the instruction files under --root. Output holds headings and counts.
//   node scripts/lean/examples/current-section-cost.mjs [--json] [--root <repo>] <lean-core.md> <baseline-AGENTS.md>
// Exit 0: both groupings made and every host total unchanged. Exit 1: missing evidence. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InputError } from "../classification-coverage.mjs";
import { GROUPS, decisionSections } from "../decision-sections.mjs";
import { closesFence, openFence } from "../section-bytes.mjs";
import { TABLE_SECTION, tableRows } from "../table-rows.mjs";

const USAGE = "usage: current-section-cost.mjs [--json] [--root <repo>] <lean-core.md> <baseline-AGENTS.md>";
const HEADER = ["Kind", "Item", "Group", "Reason"];
const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isTableLine = (line) => line.trim().startsWith("|");
const isHeader = (line) => isTableLine(line) && HEADER.every((h, i) => cells(line)[i] === h);

/** Every Kind | Item | Group | Reason table under the classification heading, outside fences, as cell arrays. */
export function classificationTables(text) {
  const tables = [];
  let fence = null;
  let inside = false;
  let current = null;
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const wasFenced = fence !== null;
    if (fence) {
      if (closesFence(line, fence)) fence = null;
    } else fence = openFence(line);
    if (wasFenced || fence) continue;
    const heading = /^## +(.+?)\s*$/.exec(line);
    if (heading) inside = heading[1] === TABLE_SECTION;
    if (!inside || heading) {
      current = null;
      continue;
    }
    if (isHeader(line)) tables.push((current = { rows: [], skip: 1 }));
    else if (current && isTableLine(line)) {
      if (current.skip > 0) current.skip -= 1; // the |---| separator under the header
      else current.rows.push(cells(line));
    } else current = null;
  }
  return tables.map((t) => t.rows);
}

/** The supplement's section rows: every table after the original one, section kind only. */
export function supplementSections(text) {
  const [, ...supplements] = classificationTables(text);
  const rows = supplements.flat().filter((c) => c[0] === "section").map(([kind, name, decision, reason]) => ({ kind, name, decision, reason }));
  return { tables: supplements.length, rows };
}

/** Both groupings, and per host what moved out of the unclassified group and whether its total is unchanged. */
export function currentSectionCost(root, leanText, baselineText) {
  const original = tableRows(leanText, baselineText);
  const supplement = supplementSections(leanText);
  const missing = [...original.missing];
  if (supplement.tables === 0) missing.push(`supplement: no second ${HEADER.join(" | ")} table under "## ${TABLE_SECTION}"`);
  const before = decisionSections(root, { rows: original.rows });
  const after = decisionSections(root, { rows: [...original.rows, ...supplement.rows] });
  missing.push(...new Set([...before.missing, ...after.missing]));
  const hosts = after.hosts.map((now) => {
    const was = before.hosts.find((h) => h.target === now.target);
    const delta = Object.fromEntries(GROUPS.map((g) => [g, now.groups[g].bytes - was.groups[g].bytes]));
    const moved = was.groups.unclassified.bytes - now.groups.unclassified.bytes;
    const sections = was.groups.unclassified.sections.filter((s) => !now.groups.unclassified.sections.includes(s));
    const unchanged = now.bytes === was.bytes && now.reconciled && was.reconciled;
    if (!unchanged) missing.push(`host ${now.target}: the total changed between the two groupings`);
    return { target: now.target, instructions: now.instructions, total: now.bytes, totalBefore: was.bytes, unchanged, moved, sections, delta };
  });
  return { originalRows: original.rows.length, supplementRows: supplement.rows.length, hosts, missing, ok: missing.length === 0 };
}

/** Plain-text report: host names, headings and counts only. */
export function format(report) {
  const lines = [`Section rows: ${report.originalRows} original rows, ${report.supplementRows} supplement section rows`];
  for (const h of report.hosts) {
    lines.push("", `${h.target} (${h.instructions})`);
    lines.push(`  moved out of unclassified: ${h.moved} bytes${h.sections.length ? `: ${h.sections.join(", ")}` : ""}`);
    for (const g of GROUPS) if (h.delta[g] !== 0) lines.push(`  ${g}: ${h.delta[g] > 0 ? "+" : ""}${h.delta[g]} bytes`);
    lines.push(`  total: ${h.totalBefore} -> ${h.total} bytes${h.unchanged ? " (unchanged)" : " CHANGED"}`);
  }
  if (report.missing.length) lines.push("");
  for (const m of report.missing) lines.push(`missing evidence: ${m}`);
  lines.push("", report.ok ? "ok: every host regrouped with its total unchanged" : "not ok: evidence is missing, so the comparison is incomplete");
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  let json = false;
  let root = fileURLToPath(new URL("../../..", import.meta.url));
  const files = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--root" && argv[i + 1]) root = argv[++i];
    else if (argv[i].startsWith("-")) files.push(null);
    else files.push(argv[i]);
  }
  if (files.length !== 2 || files.includes(null)) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const [lean, baseline] = files.map((f) => readFileSync(f, "utf8"));
    const report = currentSectionCost(root, lean, baseline);
    process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
    return report.ok ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && error?.code !== "ENOENT") throw error;
    process.stderr.write(`current-section-cost: ${error.code === "ENOENT" ? "input file not found" : error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
