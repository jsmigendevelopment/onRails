#!/usr/bin/env node
// #3292 slice 4 (M1): recorded cost per successful outcome, before and after a context cut, from two saved eval files.
// Each file is a results file evals/run.mjs wrote ({ runs: [...] }); every run, scenario and repeat in it is read.
//   node scripts/lean/eval-cost-pairs.mjs [--json] <before.json> <after.json>
//   node scripts/lean/eval-cost-pairs.mjs --json evals/results/2026-12-01-opus-0.7.0.json evals/results/2026-12-20-opus-0.8.0.json
// Only the "with" (kit) arm counts. Per task (scenario and model) and revision (before, after), spend is the sum of the
// recorded costUsd of every with-kit attempt, failed ones included; successes are counted apart. An attempt succeeds
// when its arm finished ("ok") and every check passed, the same rule evals/lib/report.mjs verdict() fails on.
// costPerSuccess = spend / successes. A missing price (costUsd null or absent) on any attempt leaves spend, and so the
// rate, unavailable; no successes leaves the rate unavailable too. The change is after minus before, only when both
// rates are available on a task both files hold.
// These are eval outcomes only, kept apart from the two real 24-hour production samples in docs/lean-core.md.
// It reads only the files it is given, runs no model and changes no harness, verdict or scenario.
// Exit 0: report written. Exit 2: bad arguments or input.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runsOf } from "../../evals/lib/report.mjs";

const USAGE = "usage: eval-cost-pairs.mjs [--json] <before.json> <after.json>";
const REVISIONS = ["before", "after"];
const NOTE = "Eval outcomes only, not the 24-hour production samples in docs/lean-core.md.";

export class InputError extends Error {}

const round = (n) => Math.round(n * 1e6) / 1e6;
const price = (c) => typeof c === "number" && Number.isFinite(c) && c >= 0;

/** A with-kit attempt succeeded: the arm finished and every check passed. */
export const succeeded = (arm) => arm.status === "ok" && Array.isArray(arm.checks) && arm.checks.every((c) => c.pass);

/** Every with-kit attempt in one results file, as { task, model, costUsd, success }. */
export function attempts(file, where = "file") {
  if (!file || !Array.isArray(file.runs)) throw new InputError(`${where}: not a saved eval results file ({ runs: [...] })`);
  const out = [];
  file.runs.forEach((run, i) => {
    if (!run || !Array.isArray(run.scenarios)) throw new InputError(`${where}: runs[${i}] has no scenarios`);
    const model = typeof run.model === "string" && run.model ? run.model : "unknown";
    for (const s of run.scenarios) {
      if (!s || typeof s.name !== "string") throw new InputError(`${where}: runs[${i}] has a scenario with no name`);
      for (const one of runsOf(s)) {
        const arm = one?.arms?.with;
        if (!arm) throw new InputError(`${where}: ${s.name} has a run with no "with" arm`);
        out.push({ task: s.name, model, costUsd: price(arm.costUsd) ? arm.costUsd : null, success: succeeded(arm) });
      }
    }
  });
  return out;
}

/** One task's spend, successes and rate in one revision. */
function tally(list) {
  const known = list.every((a) => a.costUsd !== null);
  const spendUsd = known ? round(list.reduce((n, a) => n + a.costUsd, 0)) : null;
  const successes = list.filter((a) => a.success).length;
  const costPerSuccessUsd = spendUsd !== null && successes > 0 ? round(spendUsd / successes) : null;
  const unavailable = !known ? "missing price" : successes === 0 ? "no successes" : null;
  return { attempts: list.length, failed: list.length - successes, successes, spendUsd, costPerSuccessUsd,
    ...(unavailable ? { unavailable } : {}) };
}

/** The report for two results files (already parsed). */
export function costPairs(before, after) {
  const by = new Map();
  [attempts(before, "before"), attempts(after, "after")].forEach((list, r) => {
    for (const a of list) {
      const key = JSON.stringify([a.task, a.model]);
      if (!by.has(key)) by.set(key, { task: a.task, model: a.model, before: [], after: [] });
      by.get(key)[REVISIONS[r]].push(a);
    }
  });
  const tasks = [...by.values()]
    .sort((x, y) => x.task.localeCompare(y.task) || x.model.localeCompare(y.model))
    .map(({ task, model, before: b, after: a }) => {
      const row = { task, model, before: b.length ? tally(b) : null, after: a.length ? tally(a) : null };
      const x = row.before?.costPerSuccessUsd, y = row.after?.costPerSuccessUsd;
      row.changeUsd = x != null && y != null ? round(y - x) : null;
      return row;
    });
  return { reader: "eval-cost-pairs", arm: "with", note: NOTE, tasks };
}

const usd = (n) => (n === null ? "unavailable" : `$${n.toFixed(4)}`);
const side = (t) => (t === null ? "not run" : `${usd(t.spendUsd)} spent, ${t.successes}/${t.attempts} succeeded, ${usd(t.costPerSuccessUsd)} per success${t.unavailable ? ` (${t.unavailable})` : ""}`);

/** A short markdown table. */
export function table(report) {
  const lines = ["## Recorded cost per successful outcome (with kit)", "", report.note, "",
    "| Task | Model | Before | After | Change per success |", "|---|---|---|---|---|"];
  for (const t of report.tasks) {
    const change = t.changeUsd === null ? "unavailable" : `${t.changeUsd > 0 ? "+" : t.changeUsd < 0 ? "-" : ""}$${Math.abs(t.changeUsd).toFixed(4)}`;
    lines.push(`| ${t.task} | ${t.model} | ${side(t.before)} | ${side(t.after)} | ${change} |`);
  }
  return lines.join("\n") + "\n";
}

function read(path, where) {
  let text;
  try { text = readFileSync(path, "utf8"); } catch (e) { throw new InputError(`${where}: cannot read ${path} (${e.code ?? e.message})`); }
  try { return JSON.parse(text); } catch { throw new InputError(`${where}: ${path} is not JSON`); }
}

export function main(argv) {
  const json = argv.includes("--json");
  const paths = argv.filter((a) => a !== "--json");
  if (paths.length !== 2 || paths.some((p) => p.startsWith("-"))) throw new InputError(USAGE);
  const report = costPairs(read(paths[0], "before"), read(paths[1], "after"));
  return json ? JSON.stringify(report, null, 2) + "\n" : table(report);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.stdout.write(main(process.argv.slice(2))); }
  catch (e) {
    if (!(e instanceof InputError)) throw e;
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  }
}
