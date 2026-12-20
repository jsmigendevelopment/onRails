#!/usr/bin/env node
// #3291 slice 4 (for #2481 and #2482): exposes intermittent failures that a passing repeat conceals, between two saved
// eval results files ({ runs }, as evals/run.mjs writes them), one per revision. For each scenario (matched by name) it
// reports the successes out of repeats (a repeat succeeds when its own saved verdict is not "fail"), which repeats
// failed, and the recorded passAtK, passAllK and passes when the file has them. The harness verdict is copied as saved,
// never recomputed. Across revisions it names each scenario whose consistency fell, and flags it "concealed" when the
// after verdict still passes: three clean repeats before and two clean and one failed after both read "pass" overall.
// A one-shot scenario (no --repeat) is one repeat. It reads only the two files it is given: no model, no harness, no
// network. Eval outcomes only: it never reads the real 24-hour production samples in docs/lean-core.md.
//   node scripts/lean/eval-repeat-delta.mjs [--json] <before.json> <after.json>
// Example (run from the repo root):
//   node scripts/lean/eval-repeat-delta.mjs evals/results/<before>.json evals/results/<after>.json
//   node scripts/lean/eval-repeat-delta.mjs --json evals/results/<before>.json evals/results/<after>.json
// Exit 0: a report. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { passed, runsOf } from "../../evals/lib/report.mjs";

const USAGE = "usage: eval-repeat-delta.mjs [--json] <before.json> <after.json>";

class InputError extends Error {}

const optionalBool = (v, where) => {
  if (v === undefined) return null;
  if (typeof v !== "boolean") throw new InputError(`${where}: expected true or false`);
  return v;
};

/** What the harness saved for one scenario, unchanged. Fields the file doesn't have are null. */
function recordedOf(s, where) {
  if (typeof s.verdict !== "string" || s.verdict === "") throw new InputError(`${where}.verdict: expected a nonempty string`);
  if (s.passes !== undefined && typeof s.passes !== "string") throw new InputError(`${where}.passes: expected a string like "2/3"`);
  return {
    verdict: s.verdict,
    passAtK: optionalBool(s.passAtK, `${where}.passAtK`),
    passAllK: optionalBool(s.passAllK, `${where}.passAllK`),
    passes: s.passes ?? null,
  };
}

/**
 * One revision's scenarios: Map(name -> { scenario, repeats, successes, failedRuns, recorded }). A scenario that appears
 * in several entries of "runs" adds up its repeats, and keeps one recorded block per entry. failedRuns are 1-based,
 * counted through every repeat of that scenario in the file.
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
      if (s.runs !== undefined && (!Array.isArray(s.runs) || s.runs.length === 0)) throw new InputError(`${where}.runs: expected a nonempty array`);
      const recorded = recordedOf(s, where);
      if (!scenarios.has(s.name)) scenarios.set(s.name, { scenario: s.name, repeats: 0, successes: 0, failedRuns: [], recorded: [] });
      const t = scenarios.get(s.name);
      t.recorded.push(recorded);
      runsOf(s).forEach((one, r) => {
        if (typeof one?.verdict !== "string" || one.verdict === "") throw new InputError(`${where}.runs[${r}].verdict: expected a nonempty string`);
        t.repeats += 1;
        if (one.verdict === "fail") t.failedRuns.push(t.repeats);
        else t.successes += 1;
      });
    });
  });
  return { scenarios, kitVersions: [...kitVersions] };
}

// a/b compared with c/d without floating point. Both denominators are at least 1.
const cmpRate = (a, b, c, d) => Math.sign(a * d - c * b);
const allClean = (t) => t.successes === t.repeats;
/** The harness's own verdict passes on every entry that recorded this scenario. */
const harnessPassed = (t) => t.recorded.every((r) => passed(r.verdict));

/** How a scenario's consistency moved between revisions. */
function changeOf(b, a) {
  const dir = cmpRate(a.successes, a.repeats, b.successes, b.repeats);
  if (dir < 0) return allClean(b) ? "consistency lost" : "consistency fell";
  if (dir > 0) return allClean(a) ? "consistency regained" : "consistency rose";
  return "unchanged";
}

const sideOf = (t) => ({ repeats: t.repeats, successes: t.successes, failedRuns: t.failedRuns, recorded: t.recorded, harnessPassed: harnessPassed(t) });

/** The per-scenario comparison of two parsed results files. Throws InputError on bad input. */
export function compare(before, after, { beforeLabel = "before", afterLabel = "after" } = {}) {
  const b = readRevision(before, "before");
  const a = readRevision(after, "after");
  const scenarios = [];
  const unmeasured = [];
  for (const [name, then] of b.scenarios) {
    if (!a.scenarios.has(name)) { unmeasured.push({ scenario: name, missingFrom: "after" }); continue; }
    const now = a.scenarios.get(name);
    const change = changeOf(then, now);
    const fell = change === "consistency lost" || change === "consistency fell";
    scenarios.push({ scenario: name, before: sideOf(then), after: sideOf(now), change, concealed: fell && harnessPassed(now) });
  }
  for (const name of a.scenarios.keys()) if (!b.scenarios.has(name)) unmeasured.push({ scenario: name, missingFrom: "before" });
  const fell = scenarios.filter((s) => s.change === "consistency lost" || s.change === "consistency fell");
  return {
    source: "eval results only (not the 24-hour production samples in docs/lean-core.md)",
    before: { label: beforeLabel, kitVersions: b.kitVersions },
    after: { label: afterLabel, kitVersions: a.kitVersions },
    scenarios,
    unmeasured,
    summary: {
      compared: scenarios.length,
      consistencyFell: fell.length,
      concealed: fell.filter((s) => s.concealed).length,
      consistencyRose: scenarios.filter((s) => s.change === "consistency regained" || s.change === "consistency rose").length,
    },
  };
}

const yesNo = (v) => (v === null ? "not recorded" : v ? "yes" : "no");

/** One revision of one scenario, as a line: successes, failed repeats, then what the harness recorded. */
function sideText(t) {
  const failed = t.failedRuns.length ? `, failed repeat ${t.failedRuns.join(", ")}` : "";
  const recorded = t.recorded.map((r) => `verdict ${r.verdict}, passAtK ${yesNo(r.passAtK)}, passAllK ${yesNo(r.passAllK)}${r.passes === null ? "" : `, passes ${r.passes}`}`);
  return `${t.successes}/${t.repeats} clean${failed}; harness: ${recorded.join(" | ")}`;
}

/** The plain-text report: scenarios that lost consistency first, concealed ones marked, then gains and unmeasured. */
export function format(result) {
  const lines = [
    "Intermittent failures across revisions (successes out of repeats, per scenario)",
    `Source: ${result.source}`,
    `Before: ${result.before.label}${result.before.kitVersions.length ? ` (kit ${result.before.kitVersions.join(", ")})` : ""}`,
    `After: ${result.after.label}${result.after.kitVersions.length ? ` (kit ${result.after.kitVersions.join(", ")})` : ""}`,
    "",
  ];
  const s = result.summary;
  lines.push(`${s.compared} scenario(s) compared · ${s.consistencyFell} less consistent (${s.concealed} concealed by a passing verdict) · ${s.consistencyRose} more consistent`);
  const fell = result.scenarios.filter((c) => c.change === "consistency lost" || c.change === "consistency fell");
  if (fell.length) {
    lines.push("", "Less consistent:");
    for (const c of fell) {
      const note = c.concealed ? " (CONCEALED: the harness verdict still passes)" : "";
      lines.push(`  ${c.scenario}: ${c.change}${note}`, `    before ${sideText(c.before)}`, `    after  ${sideText(c.after)}`);
    }
  }
  const rose = result.scenarios.filter((c) => c.change === "consistency regained" || c.change === "consistency rose");
  if (rose.length) {
    lines.push("", "More consistent:");
    for (const c of rose) lines.push(`  ${c.scenario}: ${c.change}; before ${c.before.successes}/${c.before.repeats} → after ${c.after.successes}/${c.after.repeats}`);
  }
  if (result.unmeasured.length) {
    lines.push("", "Not compared (scenario on one side only):");
    for (const u of result.unmeasured) lines.push(`  ${u.scenario}: missing from ${u.missingFrom}`);
  }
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
    process.stderr.write(`eval-repeat-delta: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
