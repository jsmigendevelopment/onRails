#!/usr/bin/env node
// #2966 (slice 3, for #2482): the TanStack pack's Worker environment and D1 binding lint rules over the two days around
// a rule change. Each supplied lint run carries its ESLint JSON result (`eslint --format json`), the active rule
// configuration it ran with (the `rules` of `eslint --print-config <file>`) and the files the rules apply to. A run is a
// covered observation of a rule only when the rule is on, every eligible file has a result and none of them failed to
// parse; it then counts as with or without findings. A disabled rule, a missing result or a fatal parse error is no
// clean observation. release-days.mjs sets the half-open days around the cut, [cut - 24h, cut) and [cut, cut + 24h).
// It reads only its input file.
//   node scripts/lean/pack-lint-days.mjs [--json | --cells] <input.json>
//   e.g. node scripts/lean/pack-lint-days.mjs --json pack-lint-days.json
// --cells (#3663 slice 2) prints the compliance-table cells for stack-tanstack-start in table order (item, Before,
// After), one row per rule. Each covered run is one observation of that rule, however many findings it has: a run
// without findings held, a run with findings broke. These are per-rule observations, never proof for the whole pack.
// A day is "pending" for a rule unless every run covered it (a disabled rule, a missing result or a parse error leaves
// it pending); the runs that did not cover the rule sit on their own row by reason, so a blank day never looks clean.
// Input: { "cut": "<ISO UTC>", "runs": [{ "at": "<ISO UTC run time>", "config": { "rules": { "<rule id>": <severity> } },
//   "eligible": ["<file>", ...], "results": [ ...ESLint JSON... ] }] }. A severity is 0-2, "off"/"warn"/"error" or an
// array starting with one. An eligible file matches a result whose path is the same or ends in "/<file>".
// A day with no runs, or none covered, reports its finding rate as unknown, never zero. Output holds counts and rates
// only: no file names, messages, times or input text. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pack from "../../stacks/tanstack-start/eslint-rules.js";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: pack-lint-days.mjs [--json | --cells] <input.json>";
const ITEM = "stack-tanstack-start";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const PERIODS = ["before", "after"];
const REASONS = ["disabled", "missing", "fatal"];
const SEVERITY = { off: 0, warn: 1, error: 2, 0: 0, 1: 1, 2: 2 };

// The pack's own rules for the Worker environment (stack skill, Gotcha 2) and D1 binds (Gotcha 9), as ESLint reports
// them: the plugin's name, a slash, the rule's key.
const RULE_KEYS = ["worker-env-in-handler", "d1-bind-no-undefined"];
for (const key of RULE_KEYS) if (!pack.rules[key]) throw new Error(`pack-lint-days: the pack has no rule ${key}`);
export const RULES = RULE_KEYS.map((key) => `${pack.meta.name}/${key}`);

class InputError extends Error {}

const utc = (value) => (typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN);
const slash = (path) => path.replace(/\\/g, "/");

/** The rule's severity in the supplied configuration: 0 when it is absent. */
function severity(rules, id, field) {
  if (!(id in rules)) return 0;
  const value = Array.isArray(rules[id]) ? rules[id][0] : rules[id];
  const level = SEVERITY[value];
  if (level === undefined) throw new InputError(`${field}.config.rules: expected a severity for each rule`);
  return level;
}

/** The ESLint JSON results, or undefined when the run supplied none. */
function resultsOf(value, field) {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new InputError(`${field}.results: expected the ESLint JSON array`);
  return value.map((r, j) => {
    if (!r || typeof r.filePath !== "string" || !Array.isArray(r.messages)) {
      throw new InputError(`${field}.results[${j}]: expected { filePath, messages }`);
    }
    return r;
  });
}

/** One rule's outcome in one run: disabled, missing, fatal, or covered with its finding count. */
function outcome(id, level, eligible, results) {
  if (!level) return { status: "disabled" };
  if (!results || !eligible.length) return { status: "missing" };
  let findings = 0;
  for (const file of eligible) {
    const result = results.find((r) => slash(r.filePath) === file || slash(r.filePath).endsWith(`/${file}`));
    if (!result) return { status: "missing" };
    if (result.fatalErrorCount > 0 || result.messages.some((m) => m?.fatal)) return { status: "fatal" };
    findings += result.messages.filter((m) => m?.ruleId === id).length;
  }
  return { status: "covered", findings };
}

/** The day each run belongs to and each rule's outcome in it. Throws InputError on bad input. */
function observations(input) {
  if (!input || typeof input !== "object") throw new InputError("input: expected { cut, runs }");
  if (Number.isNaN(utc(input.cut))) throw new InputError("cut: expected an ISO UTC time ending in Z");
  if (!Array.isArray(input.runs)) throw new InputError("runs: expected an array");
  const { windows } = releaseWindows({ release: input.cut });
  return input.runs.map((run, i) => {
    const field = `runs[${i}]`;
    if (!run || typeof run !== "object") throw new InputError(`${field}: expected { at, config, eligible, results }`);
    const at = utc(run.at);
    if (Number.isNaN(at)) throw new InputError(`${field}.at: expected an ISO UTC time ending in Z`);
    const rules = run.config?.rules;
    if (!rules || typeof rules !== "object" || Array.isArray(rules)) throw new InputError(`${field}.config.rules: expected an object`);
    if (!Array.isArray(run.eligible) || run.eligible.some((f) => typeof f !== "string" || !f)) {
      throw new InputError(`${field}.eligible: expected an array of file paths`);
    }
    const eligible = run.eligible.map(slash);
    const results = resultsOf(run.results, field);
    const period = PERIODS.find((p) => Date.parse(windows[p].start) <= at && at < Date.parse(windows[p].end));
    const rule = Object.fromEntries(RULES.map((id) => [id, outcome(id, severity(rules, id, field), eligible, results)]));
    return { period, rule };
  });
}

/** One rule's counts over one day's runs. The finding rate is null (unknown) when no run covered it. */
function summarise(outcomes) {
  const covered = outcomes.filter((o) => o.status === "covered");
  const withFindings = covered.filter((o) => o.findings > 0).length;
  const runs = outcomes.length;
  const coverage = !runs ? "none" : !covered.length ? "uncovered" : covered.length < runs ? "partial" : "complete";
  return {
    runs,
    covered: covered.length,
    withFindings,
    withoutFindings: covered.length - withFindings,
    findings: covered.reduce((n, o) => n + o.findings, 0),
    notCovered: Object.fromEntries(REASONS.map((r) => [r, outcomes.filter((o) => o.status === r).length])),
    coverage,
    findingRate: covered.length ? withFindings / covered.length : null,
  };
}

/** Covered lint runs with and without findings, by rule, on the day before the cut and the day from it. */
export function packLintDays(input) {
  const rows = observations(input);
  const rules = Object.fromEntries(
    RULES.map((id) => {
      const [before, after] = PERIODS.map((p) => summarise(rows.filter((r) => r.period === p).map((r) => r.rule[id])));
      const known = before.findingRate !== null && after.findingRate !== null;
      const difference = {
        findingRate: known ? after.findingRate - before.findingRate : null,
        complete: before.coverage === "complete" && after.coverage === "complete",
      };
      return [id, { before, after, difference }];
    }),
  );
  return { rules, outside: rows.filter((r) => !r.period).length };
}

const pct = (rate) => `${Math.round(rate * 1000) / 10}%`;

function formatPeriod(name, p) {
  if (p.coverage === "none") return [`  ${name}: runs 0, finding rate unknown (no runs)`];
  const n = p.notCovered;
  const gaps = `    not covered: disabled ${n.disabled}, missing ${n.missing}, fatal ${n.fatal} (coverage ${p.coverage})`;
  if (p.coverage === "uncovered") return [`  ${name}: runs ${p.runs}, covered 0, finding rate unknown (no covered run)`, gaps];
  return [
    `  ${name}: runs ${p.runs}, covered ${p.covered}: with findings ${p.withFindings}, without ${p.withoutFindings}, findings ${p.findings}, finding rate ${pct(p.findingRate)}`,
    gaps,
  ];
}

/** Plain-text report: each rule's two days and their difference, then the runs outside both days. Counts only. */
export function format(result) {
  const lines = [];
  for (const [id, r] of Object.entries(result.rules)) {
    const d = r.difference;
    const rate = d.findingRate === null ? "unknown" : `${d.findingRate >= 0 ? "+" : ""}${Math.round(d.findingRate * 1000) / 10} points`;
    lines.push(id, ...formatPeriod("before", r.before), ...formatPeriod("after", r.after),
      `  difference (after - before): finding rate ${rate}${d.findingRate !== null && !d.complete ? " (incomplete coverage)" : ""}`);
  }
  lines.push(`outside both days: runs ${result.outside}`, "");
  return lines.join("\n");
}

/** The compliance-table cells in table order: per rule, its observation row then its not-covered row. */
export function cells(result) {
  const rows = [];
  for (const [id, r] of Object.entries(result.rules)) {
    const row = (item, show) => ({ item, before: show(r.before), after: show(r.after) });
    rows.push(
      // One observation per covered run, not per finding. Only a day every run covered is scored; else pending.
      row(`${ITEM}: ${id} (per-rule lint runs, not the whole pack)`, (p) =>
        p.coverage === "complete" ? `${p.withoutFindings} held, ${p.withFindings} broke` : "pending"),
      // Runs that observed nothing for this rule: absent evidence, kept visible and never read as held.
      row(`${ITEM}: ${id} not covered (not compliance)`, (p) =>
        p.runs ? `${p.notCovered.disabled} disabled, ${p.notCovered.missing} missing, ${p.notCovered.fatal} fatal` : "no runs"),
    );
  }
  return rows;
}

/** The cells as a Markdown table (Item | Before | After), then the runs outside both days. */
export function formatCells(result) {
  const rows = cells(result).map((r) => `| ${r.item} | ${r.before} | ${r.after} |`);
  return `${["| Item | Before | After |", "|---|---|---|", ...rows].join("\n")}\noutside both days: runs ${result.outside}\n`;
}

function main(argv) {
  const mode = argv[0] === "--json" || argv[0] === "--cells" ? argv[0] : null;
  const files = mode ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = packLintDays(JSON.parse(readFileSync(files[0], "utf8")));
    const out = { "--json": () => `${JSON.stringify(result, null, 2)}\n`, "--cells": () => formatCells(result) }[mode];
    process.stdout.write(out ? out() : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`pack-lint-days: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
