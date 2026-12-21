#!/usr/bin/env node
// #3293 slice 1 (for #2481, #2482): before an eval is cited as evidence for a kept rule, show which tasks two saved
// results files actually both cover. Scenario names and optedOut records are compared, and each task lands in one place:
// shared (ran on both sides), one-sided (ran on one side only, with no record on the other) or explicitly skipped (an
// optedOut record on a side where it did not run). A side that did not run a task has no score: never a zero.
//   node scripts/lean/eval-coverage-pairs.mjs [--json] <before.json> <after.json>
//   e.g. node scripts/lean/eval-coverage-pairs.mjs --json evals/results/2026-12-01-m-0.8.json evals/results/2026-12-08-m-0.9.json
// Each file is the { runs } file evals/run.mjs appends to. Every run in it is read, and each repeat through runsOf().
// A task is one scenario name: it counts once however many repeats or runs recorded it. A name that ran in one run of a
// file and was opted out in another still ran on that side.
// It only reads the two files: no model, no network, no other files. It never changes a verdict, and these are eval
// outcomes only, kept apart from the 24-hour production samples in docs/lean-core.md. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runsOf } from "../../evals/lib/report.mjs";

const USAGE = "usage: eval-coverage-pairs.mjs [--json] <before.json> <after.json>";

export class InputError extends Error {}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** One results file read as tasks: what ran (with its verdicts and repeats) and what an optedOut record skipped. */
function side(file, label) {
  if (!isObject(file) || !Array.isArray(file.runs)) throw new InputError(`${label}: runs is not a list`);
  const ran = new Map(), skipped = new Set();
  file.runs.forEach((entry, i) => {
    if (!isObject(entry) || !Array.isArray(entry.scenarios)) throw new InputError(`${label}: runs[${i}].scenarios is not a list`);
    entry.scenarios.forEach((s, j) => {
      const where = `${label}: runs[${i}].scenarios[${j}]`;
      if (!isObject(s) || typeof s.name !== "string" || !s.name) throw new InputError(`${where}.name is not a string`);
      const repeats = runsOf(s);
      if (!Array.isArray(repeats)) throw new InputError(`${where}.runs is not a list`);
      const task = ran.get(s.name) ?? { observations: 0, repeats: 0, verdicts: [] };
      task.observations += 1;
      task.repeats += repeats.length;
      task.verdicts.push(s.verdict ?? null);
      ran.set(s.name, task);
    });
    if (entry.optedOut === undefined || entry.optedOut === null) return;
    if (!Array.isArray(entry.optedOut)) throw new InputError(`${label}: runs[${i}].optedOut is not a list`);
    entry.optedOut.forEach((name, j) => {
      if (typeof name !== "string" || !name) throw new InputError(`${label}: runs[${i}].optedOut[${j}] is not a string`);
      skipped.add(name);
    });
  });
  return { ran, skipped };
}

/** ran: it has observations. skipped: only an optedOut record. absent: neither. */
function statusOf(s, name) {
  return s.ran.has(name) ? "ran" : s.skipped.has(name) ? "skipped" : "absent";
}

/** One side of one task. A side that did not run it has no repeats or verdicts to read: null, not zero. */
function view(s, name) {
  const status = statusOf(s, name), task = s.ran.get(name);
  return task ? { status, ...task } : { status, observations: null, repeats: null, verdicts: null };
}

function categoryOf(b, a) {
  if (b === "ran" && a === "ran") return "shared";
  if (b === "skipped" || a === "skipped") return "skipped";
  return b === "ran" ? "beforeOnly" : "afterOnly";
}

/** Every task either file names, by where it was covered. Throws InputError on bad input. */
export function evalCoveragePairs(beforeFile, afterFile) {
  const before = side(beforeFile, "before"), after = side(afterFile, "after");
  const names = [...new Set([...before.ran.keys(), ...before.skipped, ...after.ran.keys(), ...after.skipped])].sort();
  const tasks = names.map((name) => {
    const b = view(before, name), a = view(after, name);
    return { name, category: categoryOf(b.status, a.status), covered: b.status === "ran" && a.status === "ran", before: b, after: a };
  });
  const pick = (category) => tasks.filter((t) => t.category === category).map((t) => t.name);
  const groups = { shared: pick("shared"), beforeOnly: pick("beforeOnly"), afterOnly: pick("afterOnly"), skipped: pick("skipped") };
  return {
    tasks,
    ...groups,
    totals: Object.fromEntries([["tasks", tasks.length], ...Object.entries(groups).map(([k, v]) => [k, v.length])]),
  };
}

const where = (v) => (v.status === "ran" ? `ran ${v.repeats}x` : v.status === "skipped" ? "opted out" : "no record");

/** Plain-text report: one line per task, then the totals. */
export function format(result) {
  const lines = result.tasks.map((t) => `${t.name}: ${t.category}; before ${where(t.before)}, after ${where(t.after)}`);
  const n = result.totals;
  lines.push(`tasks ${n.tasks}: shared ${n.shared}, before only ${n.beforeOnly}, after only ${n.afterOnly}, skipped ${n.skipped}`);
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
    const result = evalCoveragePairs(before, after);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`eval-coverage-pairs: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
