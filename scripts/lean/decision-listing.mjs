#!/usr/bin/env node
// #3009 slice 3 (for #2481 and #2482): groups each host's skill listing bytes (listing-cost.mjs, the `- name:
// description` line and its LF) by the classification decision of each skill: keep, enforce, cut, or unclassified
// when no skill row names it. The groups add up to listing-cost.mjs's total for that host, which the report checks.
// A host whose skills folder is absent, or an absent classification, is missing evidence: never a zero-byte pass.
// Read-only: the classification file it is given and the checkout's skill files. Output holds names and counts only.
//   node scripts/lean/decision-listing.mjs [--json] [--root <repo>] <classification.json>
// Example (run from the repo root, with /tmp/rows.json from table-rows.mjs):
//   node scripts/lean/decision-listing.mjs /tmp/rows.json
// Exit 0: every host grouped. Exit 1: missing evidence. Exit 2: bad arguments or input of the wrong shape.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { InputError, identity } from "./classification-coverage.mjs";
import { BYTES_PER_TOKEN, TARGETS } from "./context-size.mjs";
import { listingCost } from "./listing-cost.mjs";

const USAGE = "usage: decision-listing.mjs [--json] [--root <repo>] <classification.json>";
/** The groups a skill's listing bytes fall in, in report order. */
export const GROUPS = ["keep", "enforce", "cut", "unclassified"];

/** Skill name to decision, from a classification's skill rows. Throws InputError on a bad row. */
export function skillDecisions(classification) {
  if (!classification || !Array.isArray(classification.rows)) throw new InputError('classification: expected { "rows": [] }');
  const decisions = new Map();
  classification.rows.forEach((row, i) => {
    identity(row, `classification.rows[${i}]`);
    if (!GROUPS.slice(0, 3).includes(row.decision)) throw new InputError(`classification.rows[${i}].decision: expected keep, enforce, cut`);
    if (row.kind === "skill") decisions.set(row.name, row.decision);
  });
  return decisions;
}

/** One host's listing bytes by group, and whether the groups add up to its listing total. */
export function groupHost(root, target, decisions) {
  const cost = listingCost(root, target);
  const groups = Object.fromEntries(GROUPS.map((g) => [g, { skills: [], bytes: 0 }]));
  for (const r of cost.rows) {
    const group = groups[decisions.get(r.skill) ?? "unclassified"];
    group.skills.push(r.skill);
    group.bytes += r.bytes;
  }
  for (const g of Object.values(groups)) g.tokens = Math.ceil(g.bytes / BYTES_PER_TOKEN);
  const sum = GROUPS.reduce((s, g) => s + groups[g].bytes, 0);
  return { target, skills: cost.skills, groups, bytes: cost.totals.bytes, reconciled: sum === cost.totals.bytes };
}

/** Every host's grouping in `root`; an absent classification (undefined) or skills folder is missing evidence. */
export function decisionListing(root, classification) {
  const missing = [];
  if (classification === undefined) {
    missing.push("classification: no classification rows were supplied");
    return { hosts: [], missing, ok: false };
  }
  const decisions = skillDecisions(classification);
  const hosts = [];
  for (const target of Object.keys(TARGETS)) {
    if (!existsSync(join(root, TARGETS[target].skills))) {
      missing.push(`host ${target}: no skills folder at ${TARGETS[target].skills}`);
      continue;
    }
    const host = groupHost(root, target, decisions);
    if (!host.reconciled) missing.push(`host ${target}: groups don't add up to the listing total`);
    hosts.push(host);
  }
  return { hosts, missing, ok: missing.length === 0 };
}

/** Plain-text report: host names, skill names and counts only. */
export function format(report) {
  const lines = [`Listing bytes per decision (the \`- name: description\` line and its LF; ~tokens at ${BYTES_PER_TOKEN} bytes per token)`];
  for (const h of report.hosts) {
    lines.push("", `${h.target} (${h.skills})`);
    for (const g of GROUPS) {
      const group = h.groups[g];
      lines.push(`${String(group.bytes).padStart(8)}  ${`~${group.tokens}`.padStart(7)}  ${g} (${group.skills.length})${g === "unclassified" && group.skills.length ? `: ${group.skills.join(", ")}` : ""}`);
    }
    lines.push(`${String(h.bytes).padStart(8)}  ${"".padStart(7)}  total (listing-cost.mjs)${h.reconciled ? "" : " MISMATCH"}`);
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
    const report = decisionListing(root, classification);
    process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
    return report.ok ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError)) throw error;
    process.stderr.write(`decision-listing: ${error instanceof SyntaxError ? "input is not valid JSON" : error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
