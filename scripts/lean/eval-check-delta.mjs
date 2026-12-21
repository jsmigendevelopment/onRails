#!/usr/bin/env node
// #3291 slice 1 (for #2481 and #2482): identifies the exact behavior that regressed between two saved eval results
// files ({ runs }, as evals/run.mjs writes them), one per revision. It reads the with-kit arm only, matches scenarios by
// name and checks by ID, and shows the before and after pass counts of every check both revisions measured. A check
// whose pass rate fell is a regression, one whose rate rose an improvement, each named on its own line, so a swap of
// one pass for one failure cannot hide inside an unchanged total. A check on one side only (removed or added) stays
// unmeasured: it is listed, never scored and never counted in the totals. Repeated runs (--repeat) add up run by run;
// a one-shot scenario is one run. It reads only the two files it is given: no model, no harness, no network. Eval
// outcomes only: it never reads the real 24-hour production samples in docs/lean-core.md.
//   node scripts/lean/eval-check-delta.mjs [--json] <before.json> <after.json>
// Example (run from the repo root):
//   node scripts/lean/eval-check-delta.mjs evals/results/<before>.json evals/results/<after>.json
//   node scripts/lean/eval-check-delta.mjs --json evals/results/<before>.json evals/results/<after>.json
// Exit 0: a report. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { runsOf } from "../../evals/lib/report.mjs";

const USAGE = "usage: eval-check-delta.mjs [--json] <before.json> <after.json>";

class InputError extends Error {}

const key = (scenario, check) => JSON.stringify([scenario, check]);

/**
 * One revision's with-kit checks: Map(key -> { scenario, check, passes, runs }). A run whose with arm is missing is
 * counted in `withArmMissing` and adds nothing. A with arm whose status is not "ok" still counts: its checks are what
 * the harness saved and judged, and the count of such runs is reported as `withArmNotOk`.
 */
export function readRevision(file, side) {
  if (!file || !Array.isArray(file.runs)) throw new InputError(`${side}: expected an evals results file with "runs"`);
  const checks = new Map();
  const kitVersions = new Set();
  let withArmMissing = 0, withArmNotOk = 0;
  file.runs.forEach((entry, e) => {
    if (!Array.isArray(entry?.scenarios)) throw new InputError(`${side}.runs[${e}].scenarios: expected an array`);
    if (typeof entry.kitVersion === "string") kitVersions.add(entry.kitVersion);
    entry.scenarios.forEach((s, i) => {
      const where = `${side}.runs[${e}].scenarios[${i}]`;
      if (typeof s?.name !== "string" || s.name === "") throw new InputError(`${where}.name: expected a nonempty string`);
      if (s.runs !== undefined && !Array.isArray(s.runs)) throw new InputError(`${where}.runs: expected an array`);
      runsOf(s).forEach((one, r) => {
        const w = one?.arms?.with;
        if (!w) { withArmMissing += 1; return; }
        const at = `${where}.runs[${r}].arms.with`;
        if (!Array.isArray(w.checks)) throw new InputError(`${at}.checks: expected an array`);
        if (w.status !== "ok") withArmNotOk += 1;
        const seen = new Set();
        w.checks.forEach((c, j) => {
          if (typeof c?.id !== "string" || c.id === "") throw new InputError(`${at}.checks[${j}].id: expected a nonempty string`);
          if (typeof c.pass !== "boolean") throw new InputError(`${at}.checks[${j}].pass: expected true or false`);
          if (seen.has(c.id)) throw new InputError(`${at}: check ${c.id} is listed twice`);
          seen.add(c.id);
          const k = key(s.name, c.id);
          if (!checks.has(k)) checks.set(k, { scenario: s.name, check: c.id, passes: 0, runs: 0 });
          const t = checks.get(k);
          t.runs += 1;
          t.passes += c.pass ? 1 : 0;
        });
      });
    });
  });
  return { checks, kitVersions: [...kitVersions], withArmMissing, withArmNotOk };
}

// a/b compared with c/d without floating point. Both denominators are at least 1.
const cmpRate = (a, b, c, d) => Math.sign(a * d - c * b);

/** The per-check comparison of two parsed results files. Throws InputError on bad input. */
export function compare(before, after, { beforeLabel = "before", afterLabel = "after" } = {}) {
  const b = readRevision(before, "before");
  const a = readRevision(after, "after");
  const checks = [];
  const unmeasured = [];
  for (const [k, { scenario, check, passes, runs }] of b.checks) {
    if (!a.checks.has(k)) { unmeasured.push({ scenario, check, missingFrom: "after" }); continue; }
    const now = a.checks.get(k);
    const dir = cmpRate(now.passes, now.runs, passes, runs);
    const change = dir < 0 ? "regressed" : dir > 0 ? "improved" : "unchanged";
    checks.push({ scenario, check, before: { passes, runs }, after: { passes: now.passes, runs: now.runs }, change });
  }
  for (const [k, { scenario, check }] of a.checks) if (!b.checks.has(k)) unmeasured.push({ scenario, check, missingFrom: "before" });
  const sum = (side) => checks.reduce((t, c) => ({ passes: t.passes + c[side].passes, runs: t.runs + c[side].runs }), { passes: 0, runs: 0 });
  const totalBefore = sum("before"), totalAfter = sum("after");
  const regressed = checks.filter((c) => c.change === "regressed");
  const improved = checks.filter((c) => c.change === "improved");
  return {
    source: "eval results only (not the 24-hour production samples in docs/lean-core.md)",
    arm: "with",
    before: { label: beforeLabel, kitVersions: b.kitVersions, withArmMissing: b.withArmMissing, withArmNotOk: b.withArmNotOk },
    after: { label: afterLabel, kitVersions: a.kitVersions, withArmMissing: a.withArmMissing, withArmNotOk: a.withArmNotOk },
    checks,
    regressions: regressed.map(({ scenario, check, before: x, after: y }) => ({ scenario, check, before: x, after: y })),
    improvements: improved.map(({ scenario, check, before: x, after: y }) => ({ scenario, check, before: x, after: y })),
    unmeasured,
    summary: {
      compared: checks.length,
      regressed: regressed.length,
      improved: improved.length,
      unmeasured: unmeasured.length,
      totalBefore,
      totalAfter,
      // The case this tool exists for: the common-check total did not move, yet at least one check regressed.
      totalHidesRegression: regressed.length > 0 && totalBefore.passes === totalAfter.passes && totalBefore.runs === totalAfter.runs,
    },
  };
}

const count = (t) => `${t.passes}/${t.runs}`;
const kit = (side) => side.kitVersions.length ? ` (kit ${side.kitVersions.join(", ")})` : "";
const armNote = (side) => `${side.withArmMissing} run(s) with no with-kit arm, ${side.withArmNotOk} with a with-kit arm not ok`;

/** The plain-text report: regressions first, then improvements, every common check, and unmeasured checks. */
export function format(result) {
  const name = (c) => `${c.scenario} › ${c.check}`;
  const s = result.summary;
  const lines = [
    "Which checks regressed (with-kit arm, scenarios by name, checks by ID)",
    `Source: ${result.source}`,
    `Before: ${result.before.label}${kit(result.before)}`,
    `After: ${result.after.label}${kit(result.after)}`,
    "",
    `${s.compared} common check(s) · ${s.regressed} regressed · ${s.improved} improved · ${s.unmeasured} unmeasured`,
    `Total passes over common checks: before ${count(s.totalBefore)}, after ${count(s.totalAfter)}`,
  ];
  if (s.totalHidesRegression) lines.push("The total is unchanged, but the checks below regressed: the total hides them.");
  if (result.regressions.length) {
    lines.push("", "Regressed:");
    for (const c of result.regressions) lines.push(`  ${name(c)}: ${count(c.before)} → ${count(c.after)}`);
  }
  if (result.improvements.length) {
    lines.push("", "Improved:");
    for (const c of result.improvements) lines.push(`  ${name(c)}: ${count(c.before)} → ${count(c.after)}`);
  }
  if (result.checks.length) {
    lines.push("", "Every common check (before → after passes):");
    for (const c of result.checks) lines.push(`  ${name(c)}: ${count(c.before)} → ${count(c.after)} (${c.change})`);
  }
  if (result.unmeasured.length) {
    lines.push("", "Unmeasured (on one side only, not scored):");
    for (const u of result.unmeasured) lines.push(`  ${u.scenario} › ${u.check}: missing from ${u.missingFrom}`);
  }
  lines.push("", `Runs: before ${armNote(result.before)}; after ${armNote(result.after)}`);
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
    const result = compare(before, after, { beforeLabel: basename(files[0]), afterLabel: basename(files[1]) });
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`eval-check-delta: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
