#!/usr/bin/env node
// #2671 (for #2481, #2482): puts observed skill use beside each keep, enforce or cut decision. It joins the skill rows
// of a classification table (the classification-coverage.mjs format) to the usage counts that usage.mjs saved, and
// shows the evidence behind each decision. It reads only the two files it is given and changes no decision.
//   node scripts/lean/usage-classification.mjs [--json] <classification.json> <usage-report.md>
// The usage report is any file holding the section usage.mjs writes (docs/lean-core.md by default).
// Evidence per skill: "observed" (invocations or file loads above zero), "zero" (in the count table at zero, so it was
// instrumented and unused) or "missing" (not in the count table, so there is no evidence either way).
// Output holds skill names, decisions and counts only, never reasons or log text. Exit 0: report printed.
// Exit 2: bad input (unreadable file, invalid JSON, no usage section, invalid or repeated skill row).
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { END, START } from "./usage.mjs";

const USAGE = "usage: usage-classification.mjs [--json] <classification.json> <usage-report.md>";
const DECISIONS = ["keep", "enforce", "cut"];
const EVIDENCE = ["observed", "zero", "missing"];
const SKILL_ROW = /^\| ([A-Za-z0-9_-]+) \| (\d+) \| (\d+) \|$/;

class InputError extends Error {}

/** Skill name to { invocations, loads }, from the saved usage section. The "(other)" bucket is no kit skill. */
export function parseUsage(text) {
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  if (a === -1 || b < a) throw new InputError("usage report: no usage section");
  const lines = text.slice(a, b).split(/\r?\n/);
  const head = lines.findIndex((l) => /^\| Skill \| Invocations \| File loads \|$/.test(l.trim()));
  if (head === -1) throw new InputError("usage report: no skill table");
  const counts = new Map();
  for (const line of lines.slice(head + 2)) {
    const m = SKILL_ROW.exec(line.trim());
    if (!m) break;
    counts.set(m[1], { invocations: Number(m[2]), loads: Number(m[3]) });
  }
  return counts;
}

/** The skill rows of a classification table, checked: a name, one decision, no skill twice. */
function skillRows(classification) {
  if (!classification || !Array.isArray(classification.rows)) throw new InputError('classification: expected { "rows": [] }');
  const seen = new Set();
  const rows = [];
  classification.rows.forEach((row, i) => {
    if (row?.kind !== "skill") return;
    if (typeof row.name !== "string" || row.name.trim() === "") throw new InputError(`classification.rows[${i}].name: expected a nonempty string`);
    if (!DECISIONS.includes(row.decision)) throw new InputError(`classification.rows[${i}].decision: expected ${DECISIONS.join(", ")}`);
    if (seen.has(row.name)) throw new InputError(`classification.rows[${i}]: skill:${row.name} is classified twice`);
    seen.add(row.name);
    rows.push({ name: row.name, decision: row.decision });
  });
  return rows;
}

const tally = () => ({ skills: 0, observed: 0, zero: 0, missing: 0, invocations: 0, loads: 0 });

/** The joined report: one row per classified skill, a tally per decision and a total. Decisions pass through as given. */
export function joinUsage(classification, usage) {
  const groups = Object.fromEntries(DECISIONS.map((d) => [d, tally()]));
  const total = tally();
  const rows = skillRows(classification).map(({ name, decision }) => {
    const c = usage.get(name);
    const evidence = !c ? "missing" : c.invocations + c.loads > 0 ? "observed" : "zero";
    for (const t of [groups[decision], total]) {
      t.skills += 1;
      t[evidence] += 1;
      t.invocations += c?.invocations ?? 0;
      t.loads += c?.loads ?? 0;
    }
    return c ? { skill: name, decision, evidence, ...c } : { skill: name, decision, evidence, invocations: null, loads: null };
  });
  return { rows, groups, total };
}

const tallyText = (t) => `skills ${t.skills}, ${EVIDENCE.map((e) => `${e} ${t[e]}`).join(", ")}, invocations ${t.invocations}, loads ${t.loads}`;

/** Plain-text report: skill names, decisions and counts only. */
export function format(report) {
  const lines = report.rows.map((r) => r.evidence === "missing"
    ? `skill ${r.skill}: ${r.decision}, evidence missing`
    : `skill ${r.skill}: ${r.decision}, evidence ${r.evidence}, invocations ${r.invocations}, loads ${r.loads}`);
  for (const d of DECISIONS) lines.push(`group ${d}: ${tallyText(report.groups[d])}`);
  lines.push(`total: ${tallyText(report.total)}`);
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
    const classification = JSON.parse(readFileSync(files[0], "utf8"));
    const report = joinUsage(classification, parseUsage(readFileSync(files[1], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`usage-classification: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
