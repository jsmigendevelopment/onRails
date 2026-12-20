#!/usr/bin/env node
// #3293 slice 3 (for #2481, #2482): before an eval is cited as evidence for a kept rule, show whether the scenarios both
// saved results files share ran under the same limits: maxTurns, timeoutSec and maxBudgetUsd, the three a scenario can
// set for itself (evals/lib/args.mjs). Each limit is compared on its own, so the one that changed is named, whatever the
// verdicts were. A missing limits record never counts as equal: the scenario is then not comparable.
//   node scripts/lean/eval-limit-pairs.mjs [--json] <before.json> <after.json>
//   e.g. node scripts/lean/eval-limit-pairs.mjs --json evals/results/2026-12-01-m-0.8.json evals/results/2026-12-08-m-0.9.json
// Each file is the { runs } file evals/run.mjs appends to. Every run in it is read, and each repeat through runsOf().
// A scenario's limit is its own recorded value (scenario.limits), else the run's (run.limits), as evals/run.mjs applies
// them without flags; the file does not record whether a flag overrode a scenario's own value.
// It only reads the two files: no model, no network, no other files. It never changes a verdict, and these are eval
// outcomes only, kept apart from the 24-hour production samples in docs/lean-core.md. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { passed, runsOf } from "../../evals/lib/report.mjs";

const USAGE = "usage: eval-limit-pairs.mjs [--json] <before.json> <after.json>";
export const LIMITS = ["maxTurns", "timeoutSec", "maxBudgetUsd"];

export class InputError extends Error {}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** One limit's recorded value, or null when neither the scenario nor its run recorded it. Throws on a non-number. */
function limitOf(entry, s, key, where) {
  for (const [from, rec] of [["limits", s.limits], ["run limits", entry.limits]]) {
    const v = isObject(rec) ? rec[key] : undefined;
    if (v === undefined || v === null) continue;
    if (typeof v !== "number" || !Number.isFinite(v)) throw new InputError(`${where}: ${from}.${key} is not a number`);
    return v;
  }
  return null;
}

/** Every observation of each scenario in one results file: its limits, verdict and number of repeats. */
function observations(file, side) {
  if (!isObject(file) || !Array.isArray(file.runs)) throw new InputError(`${side}: runs is not a list`);
  const byName = new Map();
  file.runs.forEach((entry, i) => {
    if (!isObject(entry) || !Array.isArray(entry.scenarios)) throw new InputError(`${side}: runs[${i}].scenarios is not a list`);
    entry.scenarios.forEach((s, j) => {
      const where = `${side}: runs[${i}].scenarios[${j}]`;
      if (!isObject(s) || typeof s.name !== "string" || !s.name) throw new InputError(`${where}.name is not a string`);
      const limits = Object.fromEntries(LIMITS.map((key) => [key, limitOf(entry, s, key, where)]));
      const list = byName.get(s.name) ?? [];
      list.push({ limits, verdict: s.verdict ?? null, repeats: runsOf(s).length });
      byName.set(s.name, list);
    });
  });
  return byName;
}

const distinct = (values) => [...new Set(values)].sort((a, b) => (a === null) - (b === null) || a - b);

/** same: one value on both sides. missing: an observation recorded none. changed: anything else. */
function compareLimit(before, after, key) {
  const b = before.map((o) => o.limits[key]), a = after.map((o) => o.limits[key]);
  const status = b.includes(null) || a.includes(null) ? "missing" : distinct([...b, ...a]).length === 1 ? "same" : "changed";
  return { status, before: distinct(b), after: distinct(a) };
}

/** The limits of every scenario both files hold, compared one by one. Throws InputError on bad input. */
export function evalLimitPairs(beforeFile, afterFile) {
  const before = observations(beforeFile, "before"), after = observations(afterFile, "after");
  const shared = [...before.keys()].filter((n) => after.has(n)).sort();
  const scenarios = shared.map((name) => {
    const b = before.get(name), a = after.get(name);
    const limits = Object.fromEntries(LIMITS.map((key) => [key, compareLimit(b, a, key)]));
    const changed = LIMITS.filter((k) => limits[k].status === "changed");
    const missing = LIMITS.filter((k) => limits[k].status === "missing");
    const verdicts = { before: b.map((o) => o.verdict), after: a.map((o) => o.verdict) };
    return {
      name, comparable: changed.length === 0 && missing.length === 0, changed, missing, limits, verdicts,
      bothPassed: [...verdicts.before, ...verdicts.after].every((v) => passed(v)),
      observations: { before: b.length, after: a.length },
      repeats: { before: b.reduce((n, o) => n + o.repeats, 0), after: a.reduce((n, o) => n + o.repeats, 0) },
    };
  });
  return {
    limits: LIMITS,
    scenarios,
    totals: {
      shared: scenarios.length,
      comparable: scenarios.filter((s) => s.comparable).length,
      changed: scenarios.filter((s) => s.changed.length).length,
      missing: scenarios.filter((s) => s.missing.length).length,
    },
    notCompared: { beforeOnly: before.size - shared.length, afterOnly: after.size - shared.length },
  };
}

const show = (values) => values.map((v) => (v === null ? "none" : v)).join("/");

/** Plain-text report: one line per shared scenario, then the totals. */
export function format(result) {
  const lines = result.scenarios.map((s) => {
    if (s.comparable) return `${s.name}: same limits`;
    const parts = [...s.changed, ...s.missing].map((k) => `${k} ${s.limits[k].status} ${show(s.limits[k].before)} -> ${show(s.limits[k].after)}`);
    return `${s.name}: not comparable; ${parts.join("; ")}${s.bothPassed ? " (both arms passed)" : ""}`;
  });
  const t = result.totals, n = result.notCompared;
  lines.push(`shared ${t.shared}: same limits ${t.comparable}, a limit changed ${t.changed}, a limit missing ${t.missing}; `
    + `not compared: before only ${n.beforeOnly}, after only ${n.afterOnly}`);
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
    const result = evalLimitPairs(before, after);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`eval-limit-pairs: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
