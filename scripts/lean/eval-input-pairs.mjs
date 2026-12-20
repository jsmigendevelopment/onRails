#!/usr/bin/env node
// #3292 slice 1 (M1): mean input tokens of successful with-kit attempts, before and after a context cut, from two saved
// eval files. Each file is a results file evals/run.mjs wrote ({ runs: [...] }); every run, scenario and repeat is read.
//   node scripts/lean/eval-input-pairs.mjs [--json] <before.json> <after.json>
//   node scripts/lean/eval-input-pairs.mjs --json evals/results/2026-12-01-opus-0.7.0.json evals/results/2026-12-20-opus-0.8.0.json
// Only the "with" (kit) arm counts, and only its successful attempts: the arm finished ("ok") and every check passed,
// the same rule evals/lib/report.mjs verdict() fails on. A failed attempt is counted apart and never enters a mean, so
// it cannot pass for a cheaper success. Input tokens are the recorded tokens.input (new input; cache reuse is slice 2).
// A success with no numeric tokens.input is counted as unmeasured and left out of the mean.
// A pair (scenario and model) is matched when both files hold at least one measured success for it. The matched delta
// is the mean over matched pairs of (after mean - before mean), each pair weighted once, so a scenario only one file
// holds, however many runs it has, stays outside it. Unmatched pairs are listed with the reason.
// These are eval outcomes only, kept apart from the two real 24-hour production samples in docs/lean-core.md.
// It reads only the files it is given, runs no model and changes no harness, verdict or scenario.
// Exit 0: report written. Exit 2: bad arguments or input.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runsOf } from "../../evals/lib/report.mjs";

const USAGE = "usage: eval-input-pairs.mjs [--json] <before.json> <after.json>";
const REVISIONS = ["before", "after"];
const NOTE = "Eval outcomes only, not the 24-hour production samples in docs/lean-core.md.";

export class InputError extends Error {}

const round = (n) => Math.round(n * 100) / 100;
const count = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0;

/** A with-kit attempt succeeded: the arm finished and every check passed. */
export const succeeded = (arm) => arm.status === "ok" && Array.isArray(arm.checks) && arm.checks.every((c) => c.pass);

/** Every with-kit attempt in one results file, as { scenario, model, input, success }. */
export function observations(file, where = "file") {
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
        const input = count(arm.tokens?.input) ? arm.tokens.input : null;
        out.push({ scenario: s.name, model, input, success: succeeded(arm) });
      }
    }
  });
  return out;
}

/** One pair's sample sizes and mean in one revision. */
function tally(list) {
  const ok = list.filter((o) => o.success);
  const measured = ok.filter((o) => o.input !== null);
  const meanInput = measured.length ? round(measured.reduce((n, o) => n + o.input, 0) / measured.length) : null;
  return { attempts: list.length, failed: list.length - ok.length, successes: ok.length,
    measured: measured.length, meanInput };
}

const reason = (b, a) =>
  !b ? "only in after" : !a ? "only in before"
    : b.meanInput === null ? (b.successes ? "no measured success before" : "no success before")
      : a.successes ? "no measured success after" : "no success after";

/** The report for two results files (already parsed). */
export function inputPairs(before, after) {
  const by = new Map();
  [observations(before, "before"), observations(after, "after")].forEach((list, r) => {
    for (const o of list) {
      const key = JSON.stringify([o.scenario, o.model]);
      if (!by.has(key)) by.set(key, { scenario: o.scenario, model: o.model, before: [], after: [] });
      by.get(key)[REVISIONS[r]].push(o);
    }
  });
  const pairs = [...by.values()]
    .sort((x, y) => x.scenario.localeCompare(y.scenario) || x.model.localeCompare(y.model))
    .map(({ scenario, model, before: b, after: a }) => {
      const row = { scenario, model, before: b.length ? tally(b) : null, after: a.length ? tally(a) : null };
      const x = row.before?.meanInput ?? null, y = row.after?.meanInput ?? null;
      row.matched = x !== null && y !== null;
      row.change = row.matched ? round(y - x) : null;
      row.changePct = row.matched && x > 0 ? round(((y - x) / x) * 100) : null;
      if (!row.matched) row.unmatched = reason(row.before, row.after);
      return row;
    });
  const m = pairs.filter((p) => p.matched);
  const mean = (f) => (m.length ? round(m.reduce((n, p) => n + f(p), 0) / m.length) : null);
  const matched = { pairs: m.length, unmatched: pairs.length - m.length,
    meanBefore: mean((p) => p.before.meanInput), meanAfter: mean((p) => p.after.meanInput), change: mean((p) => p.change) };
  return { reader: "eval-input-pairs", arm: "with", metric: "tokens.input", note: NOTE, matched, pairs };
}

const num = (n) => (n === null ? "unavailable" : n.toLocaleString("en-US"));
const signed = (n) => (n === null ? "unavailable" : `${n > 0 ? "+" : ""}${n.toLocaleString("en-US")}`);
const side = (t) => (t === null ? "not run" : `${num(t.meanInput)} (n=${t.measured}, ${t.successes}/${t.attempts} succeeded)`);

/** A short markdown table. */
export function table(report) {
  const { matched: s } = report;
  const lines = ["## Mean input tokens of successful attempts (with kit)", "", report.note, "",
    `Matched pairs: ${s.pairs}, unmatched: ${s.unmatched}. Matched delta: ${signed(s.change)} tokens (${num(s.meanBefore)} before, ${num(s.meanAfter)} after).`, "",
    "| Scenario | Model | Before | After | Change |", "|---|---|---|---|---|"];
  for (const p of report.pairs) {
    const change = p.matched ? `${signed(p.change)}${p.changePct === null ? "" : ` (${signed(p.changePct)}%)`}` : `not matched: ${p.unmatched}`;
    lines.push(`| ${p.scenario} | ${p.model} | ${side(p.before)} | ${side(p.after)} | ${change} |`);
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
  const report = inputPairs(read(paths[0], "before"), read(paths[1], "after"));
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
