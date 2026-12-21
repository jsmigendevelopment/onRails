#!/usr/bin/env node
// #3292 slice 3 (M1): median time to finish a successful with-kit attempt, before and after a context cut, from two
// saved eval files. Each file is a results file evals/run.mjs wrote ({ runs: [...] }); every run, scenario and repeat
// is read.
//   node scripts/lean/eval-elapsed-pairs.mjs [--json] <before.json> <after.json>
//   node scripts/lean/eval-elapsed-pairs.mjs --json evals/results/2026-12-01-opus-0.7.0.json evals/results/2026-12-20-opus-0.8.0.json
// Only the "with" (kit) arm counts. Each attempt is one of three kinds:
//   success   the arm finished ("ok") and every check passed, the rule evals/lib/report.mjs verdict() fails on;
//   failed    the arm finished (or errored) but a check failed: a completion, not a success;
//   timedOut  the arm hit its time limit (status "timeout"): never a completion, shown apart.
// Only successes enter the median, so neither a quick failure nor a cut-off attempt passes for a faster finish.
// Time is the recorded arm durationMs (all of the arm's sessions). A success with no numeric durationMs is counted as
// unmeasured and left out of the median. The median, not the mean, so one slow outlier cannot move the result, and
// uneven repeat counts before and after compare fairly.
// A pair (scenario and model) is matched when both files hold at least one measured success for it. Its change is
// (after median - before median) in seconds. The matched summary is the mean over matched pairs of that change, each
// pair weighted once, so a scenario only one file holds stays outside it. Unmatched pairs are listed with the reason.
// These are eval outcomes only, kept apart from the two real 24-hour production samples in docs/lean-core.md.
// It reads only the files it is given, runs no model and changes no harness, verdict or scenario.
// Exit 0: report written. Exit 2: bad arguments or input.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runsOf } from "../../evals/lib/report.mjs";

const USAGE = "usage: eval-elapsed-pairs.mjs [--json] <before.json> <after.json>";
const REVISIONS = ["before", "after"];
const NOTE = "Eval outcomes only, not the 24-hour production samples in docs/lean-core.md.";

export class InputError extends Error {}

const round = (n) => Math.round(n * 100) / 100;
const duration = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0;

/** A with-kit attempt succeeded: the arm finished and every check passed. */
export const succeeded = (arm) => arm.status === "ok" && Array.isArray(arm.checks) && arm.checks.every((c) => c.pass);

/** The kind of one with-kit attempt: "success", "timedOut" or "failed". */
export const kindOf = (arm) => (arm.status === "timeout" ? "timedOut" : succeeded(arm) ? "success" : "failed");

/** The median of a list of numbers, or null when it is empty. */
export function median(list) {
  if (!list.length) return null;
  const s = [...list].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Every with-kit attempt in one results file, as { scenario, model, durationMs, kind }. */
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
        out.push({ scenario: s.name, model, durationMs: duration(arm.durationMs) ? arm.durationMs : null, kind: kindOf(arm) });
      }
    }
  });
  return out;
}

/** One pair's sample sizes and median in one revision. */
function tally(list) {
  const ok = list.filter((o) => o.kind === "success");
  const measured = ok.filter((o) => o.durationMs !== null).map((o) => o.durationMs);
  const timedOut = list.filter((o) => o.kind === "timedOut").length;
  const m = median(measured);
  return { attempts: list.length, completions: list.length - timedOut, successes: ok.length,
    failed: list.length - timedOut - ok.length, timedOut, measured: measured.length,
    medianMs: m === null ? null : round(m), medianSec: m === null ? null : round(m / 1000) };
}

const reason = (b, a) =>
  !b ? "only in after" : !a ? "only in before"
    : b.medianMs === null ? (b.successes ? "no measured success before" : "no success before")
      : a.successes ? "no measured success after" : "no success after";

/** The report for two results files (already parsed). */
export function elapsedPairs(before, after) {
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
      const x = row.before?.medianMs ?? null, y = row.after?.medianMs ?? null;
      row.matched = x !== null && y !== null;
      row.changeSec = row.matched ? round((y - x) / 1000) : null;
      row.changePct = row.matched && x > 0 ? round(((y - x) / x) * 100) : null;
      if (!row.matched) row.unmatched = reason(row.before, row.after);
      return row;
    });
  const m = pairs.filter((p) => p.matched);
  const mean = (f) => (m.length ? round(m.reduce((n, p) => n + f(p), 0) / m.length) : null);
  const timedOut = (r) => pairs.reduce((n, p) => n + (p[r]?.timedOut ?? 0), 0);
  const matched = { pairs: m.length, unmatched: pairs.length - m.length,
    meanBeforeSec: mean((p) => p.before.medianSec), meanAfterSec: mean((p) => p.after.medianSec),
    changeSec: mean((p) => p.changeSec), timedOut: { before: timedOut("before"), after: timedOut("after") } };
  return { reader: "eval-elapsed-pairs", arm: "with", metric: "durationMs", statistic: "median", note: NOTE, matched, pairs };
}

const num = (n) => (n === null ? "unavailable" : n.toLocaleString("en-US"));
const signed = (n) => (n === null ? "unavailable" : `${n > 0 ? "+" : ""}${n.toLocaleString("en-US")}`);
const side = (t) => (t === null ? "not run"
  : `${t.medianSec === null ? "unavailable" : `${num(t.medianSec)} s`} (n=${t.measured}, ${t.successes}/${t.completions} completions succeeded)`);
const cut = (t) => (t === null ? "-" : String(t.timedOut));

/** A short markdown table. */
export function table(report) {
  const { matched: s } = report;
  const lines = ["## Median time to finish a successful attempt (with kit)", "", report.note, "",
    `Matched pairs: ${s.pairs}, unmatched: ${s.unmatched}. Matched change: ${signed(s.changeSec)} s (${num(s.meanBeforeSec)} s before, ${num(s.meanAfterSec)} s after). Timed out: ${s.timedOut.before} before, ${s.timedOut.after} after, not counted as completions.`, "",
    "| Scenario | Model | Before | After | Change | Timed out (before/after) |", "|---|---|---|---|---|---|"];
  for (const p of report.pairs) {
    const change = p.matched ? `${signed(p.changeSec)} s${p.changePct === null ? "" : ` (${signed(p.changePct)}%)`}` : `not matched: ${p.unmatched}`;
    lines.push(`| ${p.scenario} | ${p.model} | ${side(p.before)} | ${side(p.after)} | ${change} | ${cut(p.before)}/${cut(p.after)} |`);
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
  const report = elapsedPairs(read(paths[0], "before"), read(paths[1], "after"));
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
