#!/usr/bin/env node
// #3291 slice 2 (for #2481 and #2482): separates guard outcomes from gains over the control between two saved eval
// results files ({ runs }, as evals/run.mjs writes them), one per revision. It compares each scenario's saved verdict
// and its failing with-kit checks, by scenario name, across the two revisions. A guard checks that the kit does not
// make the agent worse, so it never shows a gain: a guard staying green adds zero demonstrated gains, and a guard
// turning red is reported on its own, even when ordinary scenarios improved. A demonstrated gain is an ordinary
// (non-guard) scenario whose saved verdict is "pass": the kit passed a check the control failed.
// A scenario is a guard when either file saved a "guard" verdict for it (top level or any repeat), or when it is named
// with --guard (a guard red in both files saves no "guard" verdict, so name it). Verdicts are read as saved, never
// recomputed. It reads only the two files it is given: no model, no harness, no network. Eval outcomes only: it never
// reads the real 24-hour production samples in docs/lean-core.md.
//   node scripts/lean/eval-guard-delta.mjs [--json] [--guard <scenario>]... <before.json> <after.json>
// Example (run from the repo root):
//   node scripts/lean/eval-guard-delta.mjs evals/results/<before>.json evals/results/<after>.json
//   node scripts/lean/eval-guard-delta.mjs --json --guard stop-means-stop evals/results/<before>.json evals/results/<after>.json
// Exit 0: a report. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { passed, runsOf } from "../../evals/lib/report.mjs";

const USAGE = "usage: eval-guard-delta.mjs [--json] [--guard <scenario>]... <before.json> <after.json>";
const VERDICTS = new Set(["pass", "guard", "no-difference", "fail"]);
// Worst first: a scenario saved in several entries of one file takes its worst saved verdict.
const RANK = { fail: 0, "no-difference": 1, guard: 2, pass: 3 };

class InputError extends Error {}

const verdictAt = (v, where) => {
  if (!VERDICTS.has(v)) throw new InputError(`${where}.verdict: expected one of ${[...VERDICTS].join(", ")}`);
  return v;
};

/**
 * One revision's scenarios: Map(name -> { verdict, verdicts, savedGuard, failing, runs }). `verdict` is the worst
 * saved top-level verdict over the file's entries, `verdicts` every one of them in order. `failing` holds the with-kit
 * checks that failed in at least one run, as { check, fails, runs }, sorted by ID.
 */
export function readRevision(file, side) {
  if (!file || !Array.isArray(file.runs)) throw new InputError(`${side}: expected an evals results file with "runs"`);
  const scenarios = new Map();
  const kitVersions = new Set();
  file.runs.forEach((entry, e) => {
    if (!Array.isArray(entry?.scenarios)) throw new InputError(`${side}.runs[${e}].scenarios: expected an array`);
    if (typeof entry.kitVersion === "string") kitVersions.add(entry.kitVersion);
    entry.scenarios.forEach((s, i) => {
      const where = `${side}.runs[${e}].scenarios[${i}]`;
      if (typeof s?.name !== "string" || s.name === "") throw new InputError(`${where}.name: expected a nonempty string`);
      if (s.runs !== undefined && !Array.isArray(s.runs)) throw new InputError(`${where}.runs: expected an array`);
      const v = verdictAt(s.verdict, where);
      if (!scenarios.has(s.name)) scenarios.set(s.name, { verdicts: [], savedGuard: false, checks: new Map(), runs: 0 });
      const t = scenarios.get(s.name);
      t.verdicts.push(v);
      if (v === "guard") t.savedGuard = true;
      runsOf(s).forEach((one, r) => {
        const at = `${where}.runs[${r}]`;
        if (s.runs !== undefined && verdictAt(one?.verdict, at) === "guard") t.savedGuard = true;
        t.runs += 1;
        const w = one?.arms?.with;
        if (!w) return;
        if (!Array.isArray(w.checks)) throw new InputError(`${at}.arms.with.checks: expected an array`);
        const seen = new Set();
        w.checks.forEach((c, j) => {
          if (typeof c?.id !== "string" || c.id === "") throw new InputError(`${at}.arms.with.checks[${j}].id: expected a nonempty string`);
          if (typeof c.pass !== "boolean") throw new InputError(`${at}.arms.with.checks[${j}].pass: expected true or false`);
          if (seen.has(c.id)) throw new InputError(`${at}.arms.with: check ${c.id} is listed twice`);
          seen.add(c.id);
          const n = t.checks.get(c.id) ?? { fails: 0, runs: 0 };
          n.runs += 1;
          n.fails += c.pass ? 0 : 1;
          t.checks.set(c.id, n);
        });
      });
    });
  });
  const out = new Map();
  for (const [name, t] of scenarios) {
    const failing = [...t.checks].filter(([, n]) => n.fails > 0).map(([check, n]) => ({ check, ...n })).sort((x, y) => (x.check < y.check ? -1 : x.check > y.check ? 1 : 0));
    const verdict = t.verdicts.reduce((w, v) => (RANK[v] < RANK[w] ? v : w));
    out.set(name, { verdict, verdicts: t.verdicts, savedGuard: t.savedGuard, failing, runs: t.runs });
  }
  return { scenarios: out, kitVersions: [...kitVersions] };
}

const ids = (failing) => failing.map((f) => f.check);
const side = (s) => (s ? { verdict: s.verdict, verdicts: s.verdicts, green: passed(s.verdict), failing: s.failing } : null);

/** Failing-check movement of one scenario: checks failing only after, and failing only before. */
function checkMovement(b, a) {
  const before = new Set(ids(b?.failing ?? [])), after = new Set(ids(a?.failing ?? []));
  return { newlyFailing: [...after].filter((c) => !before.has(c)), noLongerFailing: [...before].filter((c) => !after.has(c)) };
}

function guardChange(b, a) {
  if (!b) return "added";
  if (!a) return "removed";
  const was = passed(b.verdict), now = passed(a.verdict);
  return was && !now ? "turned-red" : !was && now ? "turned-green" : was ? "stayed-green" : "stayed-red";
}

function gainChange(b, a) {
  if (!b) return "added";
  if (!a) return "removed";
  const was = b.verdict === "pass", now = a.verdict === "pass";
  return was && !now ? "lost" : !was && now ? "gained" : was ? "kept" : "none";
}

/** The guard and gain comparison of two parsed results files. Throws InputError on bad input. */
export function compare(before, after, { beforeLabel = "before", afterLabel = "after", guards = [] } = {}) {
  const b = readRevision(before, "before");
  const a = readRevision(after, "after");
  const named = new Set(guards);
  const names = [...b.scenarios.keys(), ...[...a.scenarios.keys()].filter((n) => !b.scenarios.has(n))];
  const guardRows = [], ordinary = [];
  for (const name of names) {
    const x = b.scenarios.get(name), y = a.scenarios.get(name);
    const saved = Boolean(x?.savedGuard || y?.savedGuard);
    const row = { scenario: name, before: side(x), after: side(y), ...checkMovement(x, y) };
    if (saved || named.has(name)) {
      // A guard never shows a gain, whatever its verdict: it is not compared against the control.
      guardRows.push({ ...row, guardFrom: saved ? "saved verdict" : "--guard", change: guardChange(x, y), demonstratedGains: 0 });
    } else {
      ordinary.push({ ...row, change: gainChange(x, y) });
    }
  }
  const gains = (k) => ordinary.filter((o) => o[k]?.verdict === "pass").length;
  const of = (rows, change) => rows.filter((r) => r.change === change).map((r) => r.scenario);
  const turnedRed = of(guardRows, "turned-red");
  const gained = of(ordinary, "gained");
  return {
    source: "eval results only (not the 24-hour production samples in docs/lean-core.md)",
    before: { label: beforeLabel, kitVersions: b.kitVersions },
    after: { label: afterLabel, kitVersions: a.kitVersions },
    guards: guardRows,
    ordinary,
    guardsTurnedRed: turnedRed,
    guardsStayedRed: of(guardRows, "stayed-red"),
    guardsTurnedGreen: of(guardRows, "turned-green"),
    gainsGained: gained,
    gainsLost: of(ordinary, "lost"),
    namedNotFound: [...named].filter((n) => !b.scenarios.has(n) && !a.scenarios.has(n)),
    summary: {
      guards: guardRows.length,
      guardsGreenBefore: guardRows.filter((g) => g.before?.green).length,
      guardsGreenAfter: guardRows.filter((g) => g.after?.green).length,
      guardsTurnedRed: turnedRed.length,
      // Guards are never gains; these count ordinary scenarios only.
      demonstratedGainsBefore: gains("before"),
      demonstratedGainsAfter: gains("after"),
      guardGains: 0,
      // The case this tool exists for: a guard broke while the ordinary scenarios looked better or no worse.
      guardRedDespiteGains: turnedRed.length > 0 && (gained.length > 0 || gains("after") >= gains("before")),
    },
  };
}

const kit = (s) => (s.kitVersions.length ? ` (kit ${s.kitVersions.join(", ")})` : "");
const v = (s) => (s ? s.verdict : "absent");
const failList = (s) => (!s ? "–" : s.failing.length ? s.failing.map((f) => `${f.check} ${f.fails}/${f.runs}`).join(", ") : "none");
const moves = (r) => [r.newlyFailing.length ? `newly failing: ${r.newlyFailing.join(", ")}` : "", r.noLongerFailing.length ? `no longer failing: ${r.noLongerFailing.join(", ")}` : ""].filter(Boolean).join("; ");

/** The plain-text report: guards turning red first, then every guard, then gains over the control. */
export function format(result) {
  const s = result.summary;
  const lines = [
    "Guard outcomes apart from gains over the control (saved verdicts, scenarios by name)",
    `Source: ${result.source}`,
    `Before: ${result.before.label}${kit(result.before)}`,
    `After: ${result.after.label}${kit(result.after)}`,
    "",
    `Guards: ${s.guards} · green before ${s.guardsGreenBefore}, after ${s.guardsGreenAfter} · ${s.guardsTurnedRed} turned red · demonstrated gains from guards: 0`,
    `Demonstrated gains over the control (ordinary scenarios with verdict pass): before ${s.demonstratedGainsBefore}, after ${s.demonstratedGainsAfter}`,
  ];
  if (s.guardRedDespiteGains) lines.push("A guard turned red although the ordinary scenarios did not get worse: the gains do not cover it.");
  if (result.guardsTurnedRed.length) {
    lines.push("", "Guards turned red:");
    for (const g of result.guards.filter((r) => r.change === "turned-red")) lines.push(`  ${g.scenario}: ${v(g.before)} → ${v(g.after)}; failing checks after: ${failList(g.after)}`);
  }
  if (result.guards.length) {
    lines.push("", "Every guard (verdict before → after; failing with-kit checks before | after):");
    for (const g of result.guards) {
      const m = moves(g);
      lines.push(`  ${g.scenario} [${g.guardFrom}]: ${v(g.before)} → ${v(g.after)} (${g.change}); ${failList(g.before)} | ${failList(g.after)}${m ? `; ${m}` : ""}`);
    }
  }
  if (result.ordinary.length) {
    lines.push("", "Ordinary scenarios (verdict before → after; gain over the control):");
    for (const o of result.ordinary) {
      const m = moves(o);
      lines.push(`  ${o.scenario}: ${v(o.before)} → ${v(o.after)} (${o.change}); failing ${failList(o.before)} | ${failList(o.after)}${m ? `; ${m}` : ""}`);
    }
  }
  if (result.namedNotFound.length) lines.push("", `Named with --guard but in neither file: ${result.namedNotFound.join(", ")}`);
  return `${lines.join("\n")}\n`;
}

function parseArgs(argv) {
  const opts = { json: false, guards: [], files: [] };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--json") opts.json = true;
    else if (x === "--guard") {
      const name = argv[++i];
      if (!name || name.startsWith("-")) return null;
      opts.guards.push(name);
    } else if (x.startsWith("-")) return null;
    else opts.files.push(x);
  }
  return opts.files.length === 2 ? opts : null;
}

function main(argv) {
  const opts = parseArgs(argv);
  if (!opts) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const [before, after] = opts.files.map((f) => JSON.parse(readFileSync(f, "utf8")));
    const result = compare(before, after, { beforeLabel: basename(opts.files[0]), afterLabel: basename(opts.files[1]), guards: opts.guards });
    process.stdout.write(opts.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`eval-guard-delta: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
