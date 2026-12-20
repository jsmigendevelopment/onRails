#!/usr/bin/env node
// #3292 slice 2 (M1): separate cache reuse from new input, before and after a context cut, from two saved eval files.
// Each file is a results file evals/run.mjs wrote ({ runs: [...] }); every run, scenario and repeat in it is read.
//   node scripts/lean/eval-cache-pairs.mjs [--json] <before.json> <after.json>
//   node scripts/lean/eval-cache-pairs.mjs --json evals/results/2026-12-01-opus-0.7.0.json evals/results/2026-12-20-opus-0.8.0.json
// Only the "with" (kit) arm counts, and only successful attempts: the arm finished ("ok") and every check passed, the
// same rule evals/lib/report.mjs verdict() fails on. A failed attempt is counted apart, never averaged in.
// Per scenario and model, each revision (before, after) shows the mean input, cacheRead and cacheWrite tokens of its
// successful attempts, and the cache reuse share: cacheRead / (input + cacheRead + cacheWrite). Each field is its own
// change (after minus before), so an equal input count with more cache reuse shows input +0 and cacheRead up.
// Missing cache data (no tokens record, or a field absent or not a number) on any successful attempt leaves that
// field, and the reuse share, unknown (null): it never counts as 0. Only scenario and model pairs both files ran are
// matched; a pair only one file holds is listed apart and stays outside every change.
// These are eval outcomes only, kept apart from the two real 24-hour production samples in docs/lean-core.md.
// It reads only the files it is given, runs no model and changes no harness, verdict or scenario.
// Exit 0: report written. Exit 2: bad arguments or input.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runsOf } from "../../evals/lib/report.mjs";

const USAGE = "usage: eval-cache-pairs.mjs [--json] <before.json> <after.json>";
const REVISIONS = ["before", "after"];
export const FIELDS = ["input", "cacheRead", "cacheWrite"];
const NOTE = "Eval outcomes only, not the 24-hour production samples in docs/lean-core.md.";

export class InputError extends Error {}

const round = (n) => Math.round(n * 1e4) / 1e4;
const count = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** A with-kit attempt succeeded: the arm finished and every check passed. */
export const succeeded = (arm) => arm.status === "ok" && Array.isArray(arm.checks) && arm.checks.every((c) => c.pass);

/** Every with-kit attempt in one results file, as { scenario, model, success, tokens: { input, cacheRead, cacheWrite } }. */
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
        const t = arm.tokens && typeof arm.tokens === "object" ? arm.tokens : {};
        const tokens = Object.fromEntries(FIELDS.map((f) => [f, count(t[f]) ? t[f] : null]));
        out.push({ scenario: s.name, model, success: succeeded(arm), tokens });
      }
    }
  });
  return out;
}

/** One pair's successful-attempt means in one revision. */
function tally(list) {
  const ok = list.filter((a) => a.success);
  const mean = (f) => (ok.length && ok.every((a) => a.tokens[f] !== null)
    ? round(ok.reduce((n, a) => n + a.tokens[f], 0) / ok.length) : null);
  const means = Object.fromEntries(FIELDS.map((f) => [f, mean(f)]));
  const known = FIELDS.every((f) => means[f] !== null);
  const total = known ? means.input + means.cacheRead + means.cacheWrite : 0;
  const reuseShare = known && total > 0 ? round(means.cacheRead / total) : null;
  const unknown = FIELDS.filter((f) => means[f] === null);
  return { attempts: list.length, successes: ok.length, failed: list.length - ok.length, ...means, reuseShare,
    ...(ok.length === 0 ? { unknown: "no successes" } : unknown.length ? { unknown: `missing ${unknown.join(", ")}` } : {}) };
}

const diff = (x, y) => (x !== null && y !== null ? round(y - x) : null);

/** The report for two results files (already parsed). */
export function cachePairs(before, after) {
  const by = new Map();
  [attempts(before, "before"), attempts(after, "after")].forEach((list, r) => {
    for (const a of list) {
      const key = JSON.stringify([a.scenario, a.model]);
      if (!by.has(key)) by.set(key, { scenario: a.scenario, model: a.model, before: [], after: [] });
      by.get(key)[REVISIONS[r]].push(a);
    }
  });
  const rows = [...by.values()].sort((x, y) => x.scenario.localeCompare(y.scenario) || x.model.localeCompare(y.model));
  const pairs = [], unmatched = [];
  for (const { scenario, model, before: b, after: a } of rows) {
    if (!b.length || !a.length) {
      const only = b.length ? "before" : "after";
      unmatched.push({ scenario, model, only, [only]: tally(b.length ? b : a) });
      continue;
    }
    const x = tally(b), y = tally(a);
    const change = Object.fromEntries([...FIELDS, "reuseShare"].map((f) => [f, diff(x[f], y[f])]));
    pairs.push({ scenario, model, before: x, after: y, change });
  }
  return { reader: "eval-cache-pairs", arm: "with", note: NOTE, pairs, unmatched };
}

const num = (n) => (n === null ? "unknown" : String(n));
const pct = (n) => (n === null ? "unknown" : `${round(n * 100)}%`);
const signed = (n, f = String) => (n === null ? "unknown" : `${n > 0 ? "+" : ""}${f(n)}`);
const side = (t) => `n=${t.successes}/${t.attempts}: input ${num(t.input)}, cacheRead ${num(t.cacheRead)}, cacheWrite ${num(t.cacheWrite)}, reuse ${pct(t.reuseShare)}${t.unknown ? ` (${t.unknown})` : ""}`;

/** A short markdown table. */
export function table(report) {
  const lines = ["## Cache reuse and new input on successful matched tasks (with kit, means)", "", report.note, "",
    "| Scenario | Model | Before | After | Change input | Change cacheRead | Change cacheWrite | Change reuse |",
    "|---|---|---|---|---|---|---|---|"];
  for (const p of report.pairs) {
    const c = p.change;
    lines.push(`| ${p.scenario} | ${p.model} | ${side(p.before)} | ${side(p.after)} | ${signed(c.input)} | ${signed(c.cacheRead)} | ${signed(c.cacheWrite)} | ${signed(c.reuseShare === null ? null : round(c.reuseShare * 100), (n) => `${n} pts`)} |`);
  }
  if (report.unmatched.length) {
    lines.push("", "Not matched (only one file ran it; outside every change):", "");
    for (const u of report.unmatched) lines.push(`- ${u.scenario} · ${u.model}: ${u.only} only, ${side(u[u.only])}`);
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
  const report = cachePairs(read(paths[0], "before"), read(paths[1], "after"));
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
