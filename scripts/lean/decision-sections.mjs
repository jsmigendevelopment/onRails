#!/usr/bin/env node
// #3009 slice 4 (for #2481 and #2482): groups each host's expanded instruction bytes (section-bytes.mjs: the preamble,
// one row per AGENTS.md `## ` heading, and the import wrapper) by the classification decision of each section: keep,
// enforce, cut, or unclassified when no section row names it. The preamble and the wrapper are their own groups.
// Rule rows add no bytes: a standing rule's text is already inside its section's bytes, so counting it again would
// double it. The groups add up to section-bytes.mjs's total for the host (context-size's instructions), which the
// report checks. An absent classification or instruction file is missing evidence: never a zero-byte pass.
// Read-only: the classification file it is given and the checkout's instruction files. Output holds headings and counts.
//   node scripts/lean/decision-sections.mjs [--json] [--root <repo>] <classification.json>
// Example (run from the repo root, with /tmp/rows.json from table-rows.mjs):
//   node scripts/lean/decision-sections.mjs /tmp/rows.json
// Exit 0: every host grouped. Exit 1: missing evidence. Exit 2: bad arguments or input of the wrong shape.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { InputError, identity } from "./classification-coverage.mjs";
import { BYTES_PER_TOKEN, TARGETS } from "./context-size.mjs";
import { breakdownTarget } from "./section-bytes.mjs";

const USAGE = "usage: decision-sections.mjs [--json] [--root <repo>] <classification.json>";
const DECISIONS = ["keep", "enforce", "cut"];
/** The groups a host's instruction bytes fall in, in report order. */
export const GROUPS = [...DECISIONS, "unclassified", "preamble", "wrapper"];

/** Section name to decision, from a classification's section rows, and how many rule rows it holds. */
export function sectionDecisions(classification) {
  if (!classification || !Array.isArray(classification.rows)) throw new InputError('classification: expected { "rows": [] }');
  const decisions = new Map();
  let rules = 0;
  classification.rows.forEach((row, i) => {
    identity(row, `classification.rows[${i}]`);
    if (!DECISIONS.includes(row.decision)) throw new InputError(`classification.rows[${i}].decision: expected ${DECISIONS.join(", ")}`);
    if (row.kind === "section") decisions.set(row.name, row.decision);
    if (row.kind === "rule") rules += 1;
  });
  return { decisions, rules };
}

/** One host's instruction bytes by group, and whether the groups add up to its total. */
export function groupHost(root, target, decisions) {
  const breakdown = breakdownTarget(root, target);
  const groups = Object.fromEntries(GROUPS.map((g) => [g, { sections: [], bytes: 0 }]));
  for (const r of breakdown.rows) {
    const name = r.part === "section" ? r.label.replace(/^## +/, "") : null;
    const group = groups[name === null ? r.part : decisions.get(name) ?? "unclassified"];
    if (name !== null) group.sections.push(name);
    group.bytes += r.bytes;
  }
  for (const g of Object.values(groups)) g.tokens = Math.ceil(g.bytes / BYTES_PER_TOKEN);
  const sum = GROUPS.reduce((s, g) => s + groups[g].bytes, 0);
  return { target, instructions: TARGETS[target].instructions, groups, bytes: breakdown.bytes, reconciled: sum === breakdown.bytes };
}

/** Every host's grouping in `root`; an absent classification (undefined) or instruction file is missing evidence. */
export function decisionSections(root, classification) {
  if (classification === undefined) return { hosts: [], rulesNotAdded: 0, missing: ["classification: no classification rows were supplied"], ok: false };
  const { decisions, rules } = sectionDecisions(classification);
  const missing = [];
  const hosts = [];
  for (const target of Object.keys(TARGETS)) {
    if (!existsSync(join(root, TARGETS[target].instructions))) {
      missing.push(`host ${target}: no instruction file at ${TARGETS[target].instructions}`);
      continue;
    }
    const host = groupHost(root, target, decisions);
    if (!host.reconciled) missing.push(`host ${target}: groups don't add up to the instruction total`);
    hosts.push(host);
  }
  return { hosts, rulesNotAdded: rules, missing, ok: missing.length === 0 };
}

/** Plain-text report: host names, headings and counts only. */
export function format(report) {
  const lines = [`Instruction bytes per section decision (~tokens at ${BYTES_PER_TOKEN} bytes per token)`];
  lines.push(`Rule rows not added again: ${report.rulesNotAdded} (their bytes are inside their section)`);
  for (const h of report.hosts) {
    lines.push("", `${h.target} (${h.instructions})`);
    for (const g of GROUPS) {
      const group = h.groups[g];
      const named = g === "unclassified" && group.sections.length ? `: ${group.sections.join(", ")}` : "";
      lines.push(`${String(group.bytes).padStart(8)}  ${`~${group.tokens}`.padStart(7)}  ${g}${DECISIONS.includes(g) || g === "unclassified" ? ` (${group.sections.length})` : ""}${named}`);
    }
    lines.push(`${String(h.bytes).padStart(8)}  ${"".padStart(7)}  total (section-bytes.mjs)${h.reconciled ? "" : " MISMATCH"}`);
  }
  if (report.missing.length) lines.push("");
  for (const m of report.missing) lines.push(`missing evidence: ${m}`);
  lines.push("", report.ok ? "ok: every host grouped and reconciled" : "not ok: evidence is missing, so the grouping is incomplete");
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  let json = false;
  let root = fileURLToPath(new URL("../..", import.meta.url));
  const files = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--root" && argv[i + 1]) root = argv[++i];
    else if (argv[i].startsWith("-")) files.push(null);
    else files.push(argv[i]);
  }
  if (files.length !== 1 || files[0] === null) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const classification = existsSync(files[0]) ? JSON.parse(readFileSync(files[0], "utf8")) : undefined;
    const report = decisionSections(root, classification);
    process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
    return report.ok ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError)) throw error;
    process.stderr.write(`decision-sections: ${error instanceof SyntaxError ? "input is not valid JSON" : error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
