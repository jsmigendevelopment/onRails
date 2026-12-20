#!/usr/bin/env node
// #3293 slice 4 (for #2481, #2482): before an eval is cited as evidence for a kept rule, reconcile the repeats each
// scenario was planned with against the runs its saved results actually hold. Every recorded run is sorted into one of
// three groups: complete (both arms ran to status "ok"), single arm (one arm ok, the other failed, timed out or is not
// recorded) and unsuccessful (no arm ok). Planned repeats with no recorded run are absent. Nothing is filled in: an
// absent repeat has no verdict, and a recorded run keeps only the verdict the file gave it.
//   node scripts/lean/eval-attempt-gaps.mjs [--json] <before.json> <after.json>
//   e.g. node scripts/lean/eval-attempt-gaps.mjs --json evals/results/2026-12-01-m-0.8.json evals/results/2026-12-08-m-0.9.json
// Each file is the { runs } file evals/run.mjs appends to. Every run in it is read, and each repeat through runsOf().
// The planned count is the scenario's own repeat, else its run's repeat, else 1, as evals/run.mjs writes them.
// It only reads the two files: no model, no network, no other files. It never changes a verdict, and these are eval
// outcomes only, kept apart from the 24-hour production samples in docs/lean-core.md. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runsOf } from "../../evals/lib/report.mjs";

const USAGE = "usage: eval-attempt-gaps.mjs [--json] <before.json> <after.json>";
export const ARMS = ["with", "without"];

export class InputError extends Error {}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v) => Number.isInteger(v) && v >= 1;

/** complete, single-arm or unsuccessful: how many of the two arms of one recorded run ended "ok". */
function classify(run, where) {
  if (!isObject(run) || (run.arms !== undefined && !isObject(run.arms))) throw new InputError(`${where}.arms is not an object`);
  const ok = ARMS.filter((arm) => isObject(run.arms?.[arm]) && run.arms[arm].status === "ok").length;
  return ok === 2 ? "complete" : ok === 1 ? "singleArm" : "unsuccessful";
}

/** One scenario's planned repeats and recorded runs in one results file, summed over every run that holds it. */
function tally(file, side) {
  if (!isObject(file) || !Array.isArray(file.runs)) throw new InputError(`${side}: runs is not a list`);
  const byName = new Map();
  file.runs.forEach((entry, i) => {
    if (!isObject(entry) || !Array.isArray(entry.scenarios)) throw new InputError(`${side}: runs[${i}].scenarios is not a list`);
    if (entry.repeat !== undefined && !isCount(entry.repeat)) throw new InputError(`${side}: runs[${i}].repeat is not a positive whole number`);
    entry.scenarios.forEach((s, j) => {
      const where = `${side}: runs[${i}].scenarios[${j}]`;
      if (!isObject(s) || typeof s.name !== "string" || !s.name) throw new InputError(`${where}.name is not a string`);
      if (s.repeat !== undefined && !isCount(s.repeat)) throw new InputError(`${where}.repeat is not a positive whole number`);
      if (s.runs !== undefined && !Array.isArray(s.runs)) throw new InputError(`${where}.runs is not a list`);
      const t = byName.get(s.name) ?? { planned: 0, recorded: 0, complete: 0, singleArm: 0, unsuccessful: 0, verdicts: [] };
      t.planned += s.repeat ?? entry.repeat ?? 1;
      runsOf(s).forEach((run, r) => {
        t[classify(run, `${where}.runs[${r}]`)] += 1;
        t.recorded += 1;
        t.verdicts.push(typeof run?.verdict === "string" ? run.verdict : null);
      });
      byName.set(s.name, t);
    });
  });
  for (const t of byName.values()) {
    t.absent = Math.max(0, t.planned - t.recorded);
    t.extra = Math.max(0, t.recorded - t.planned);
  }
  return byName;
}

const GROUPS = ["planned", "recorded", "complete", "singleArm", "unsuccessful", "absent", "extra"];
const sum = (rows, side) => Object.fromEntries(GROUPS.map((g) => [g, rows.reduce((n, s) => n + (s[side]?.[g] ?? 0), 0)]));

/** Every scenario either file holds, with each side's planned and recorded runs. Throws InputError on bad input. */
export function evalAttemptGaps(beforeFile, afterFile) {
  const before = tally(beforeFile, "before"), after = tally(afterFile, "after");
  const names = [...new Set([...before.keys(), ...after.keys()])].sort();
  const scenarios = names.map((name) => {
    const b = before.get(name) ?? null, a = after.get(name) ?? null;
    return {
      name, before: b, after: a,
      // Complete runs both sides hold, one for one. Not a verdict: only how many runs could be set side by side.
      completePairs: b && a ? Math.min(b.complete, a.complete) : 0,
      gaps: Boolean(!b || !a || [b, a].some((t) => t.absent || t.singleArm || t.unsuccessful)),
    };
  });
  return {
    scenarios,
    totals: {
      scenarios: scenarios.length,
      withGaps: scenarios.filter((s) => s.gaps).length,
      completePairs: scenarios.reduce((n, s) => n + s.completePairs, 0),
      before: sum(scenarios, "before"),
      after: sum(scenarios, "after"),
    },
  };
}

function side(t) {
  if (!t) return "not in this file";
  const parts = [`planned ${t.planned}`, `complete ${t.complete}`, `single arm ${t.singleArm}`, `unsuccessful ${t.unsuccessful}`, `absent ${t.absent}`];
  if (t.extra) parts.push(`extra ${t.extra}`);
  return parts.join(", ");
}

/** Plain-text report: one line per scenario, then the totals. */
export function format(result) {
  const lines = result.scenarios.map((s) => `${s.name}: before ${side(s.before)}; after ${side(s.after)}; complete pairs ${s.completePairs}`);
  const t = result.totals;
  lines.push(`scenarios ${t.scenarios}, with gaps ${t.withGaps}, complete pairs ${t.completePairs}; `
    + `before ${side(t.before)}; after ${side(t.after)}`);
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
    const result = evalAttemptGaps(before, after);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`eval-attempt-gaps: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
