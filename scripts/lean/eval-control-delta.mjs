#!/usr/bin/env node
// #3291 slice 3 (for #2481 and #2482): shows where the kit stopped helping between two saved eval results files
// ({ runs }, as evals/run.mjs writes them), one per revision. Inside each run it pairs the "with" and "without" result
// of every check by ID. A pair is a win when the kit passes and the control fails, a loss the other way round, and a
// tie otherwise. Across revisions it names each check whose win rate fell, and why: the control caught up (its pass
// rate rose), the kit is newly failing (its pass rate fell), or both. Incomplete pairs are counted and left out: an
// arm missing or not "ok", or a check on one arm only. It reads only the two files it is given: no model, no harness,
// no network. Eval outcomes only: it never reads the real 24-hour production samples in docs/lean-core.md.
//   node scripts/lean/eval-control-delta.mjs [--json] <before.json> <after.json>
// Example (run from the repo root):
//   node scripts/lean/eval-control-delta.mjs evals/results/<before>.json evals/results/<after>.json
//   node scripts/lean/eval-control-delta.mjs --json evals/results/<before>.json evals/results/<after>.json
// Exit 0: a report. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { runsOf } from "../../evals/lib/report.mjs";

const USAGE = "usage: eval-control-delta.mjs [--json] <before.json> <after.json>";

class InputError extends Error {}

const key = (scenario, check) => JSON.stringify([scenario, check]);

/** One arm's checks as Map(id -> pass). Throws InputError on a malformed or repeated check. */
function checksOf(arm, where) {
  if (!Array.isArray(arm.checks)) throw new InputError(`${where}.checks: expected an array`);
  const checks = new Map();
  arm.checks.forEach((c, i) => {
    if (typeof c?.id !== "string" || c.id === "") throw new InputError(`${where}.checks[${i}].id: expected a nonempty string`);
    if (typeof c.pass !== "boolean") throw new InputError(`${where}.checks[${i}].pass: expected true or false`);
    if (checks.has(c.id)) throw new InputError(`${where}: check ${c.id} is listed twice`);
    checks.set(c.id, c.pass);
  });
  return checks;
}

const emptyTally = () => ({ paired: 0, wins: 0, ties: 0, losses: 0, withPasses: 0, withoutPasses: 0 });

/**
 * One revision's paired results: Map(key -> { scenario, check, tally }) plus the pairs left out, by reason.
 * Pairs are made inside each run (each repeat of each scenario of each entry), never across runs.
 */
export function pairRevision(file, side) {
  if (!file || !Array.isArray(file.runs)) throw new InputError(`${side}: expected an evals results file with "runs"`);
  const checks = new Map();
  const excluded = { armMissing: 0, armNotOk: 0, oneArmOnly: 0 };
  const kitVersions = new Set();
  file.runs.forEach((entry, e) => {
    if (!Array.isArray(entry?.scenarios)) throw new InputError(`${side}.runs[${e}].scenarios: expected an array`);
    if (typeof entry.kitVersion === "string") kitVersions.add(entry.kitVersion);
    entry.scenarios.forEach((s, i) => {
      const where = `${side}.runs[${e}].scenarios[${i}]`;
      if (typeof s?.name !== "string" || s.name === "") throw new InputError(`${where}.name: expected a nonempty string`);
      runsOf(s).forEach((one, r) => {
        const arms = one?.arms ?? {};
        const w = arms.with, o = arms.without;
        if (!w || !o) { excluded.armMissing += 1; return; }
        const withChecks = checksOf(w, `${where}.runs[${r}].arms.with`);
        const withoutChecks = checksOf(o, `${where}.runs[${r}].arms.without`);
        const ids = new Set([...withChecks.keys(), ...withoutChecks.keys()]);
        if (w.status !== "ok" || o.status !== "ok") { excluded.armNotOk += ids.size; return; }
        for (const id of ids) {
          if (!withChecks.has(id) || !withoutChecks.has(id)) { excluded.oneArmOnly += 1; continue; }
          const k = key(s.name, id);
          if (!checks.has(k)) checks.set(k, { scenario: s.name, check: id, tally: emptyTally() });
          const t = checks.get(k).tally;
          const kit = withChecks.get(id), control = withoutChecks.get(id);
          t.paired += 1;
          t.withPasses += kit ? 1 : 0;
          t.withoutPasses += control ? 1 : 0;
          if (kit && !control) t.wins += 1;
          else if (!kit && control) t.losses += 1;
          else t.ties += 1;
        }
      });
    });
  });
  return { checks, excluded, kitVersions: [...kitVersions] };
}

// a/b compared with c/d without floating point. Both denominators are at least 1.
const cmpRate = (a, b, c, d) => Math.sign(a * d - c * b);

/** Why a check's win rate moved, from the two tallies. */
function causesOf(b, a) {
  const causes = [];
  if (cmpRate(a.withoutPasses, a.paired, b.withoutPasses, b.paired) > 0) causes.push("control caught up");
  if (cmpRate(a.withPasses, a.paired, b.withPasses, b.paired) < 0) causes.push("kit newly failing");
  return causes;
}

/** The change in one check's directional result between revisions. */
function changeOf(b, a) {
  const dir = cmpRate(a.wins, a.paired, b.wins, b.paired);
  if (dir < 0) return a.wins === 0 ? "win lost" : "win shrank";
  if (dir > 0) return b.wins === 0 ? "win gained" : "win grew";
  return "unchanged";
}

/** The per-check comparison of two parsed results files. Throws InputError on bad input. */
export function compare(before, after, { beforeLabel = "before", afterLabel = "after" } = {}) {
  const b = pairRevision(before, "before");
  const a = pairRevision(after, "after");
  const checks = [];
  const unmeasured = [];
  for (const [k, { scenario, check, tally }] of b.checks) {
    if (!a.checks.has(k)) { unmeasured.push({ scenario, check, missingFrom: "after" }); continue; }
    const now = a.checks.get(k).tally;
    const change = changeOf(tally, now);
    const causes = change === "win lost" || change === "win shrank" ? causesOf(tally, now) : [];
    checks.push({ scenario, check, before: tally, after: now, change, causes });
  }
  for (const [k, { scenario, check }] of a.checks) if (!b.checks.has(k)) unmeasured.push({ scenario, check, missingFrom: "before" });
  const lost = checks.filter((c) => c.change === "win lost" || c.change === "win shrank");
  const count = (cause) => lost.filter((c) => c.causes.includes(cause)).length;
  return {
    source: "eval results only (not the 24-hour production samples in docs/lean-core.md)",
    before: { label: beforeLabel, kitVersions: b.kitVersions, excluded: b.excluded },
    after: { label: afterLabel, kitVersions: a.kitVersions, excluded: a.excluded },
    checks,
    unmeasured,
    summary: {
      compared: checks.length,
      winsLost: lost.length,
      controlCaughtUp: count("control caught up"),
      kitNewlyFailing: count("kit newly failing"),
      winsGained: checks.filter((c) => c.change === "win gained" || c.change === "win grew").length,
    },
  };
}

const rate = (n, t) => `${n}/${t.paired}`;
const excludedText = (x) => `${x.armMissing} with an arm missing, ${x.armNotOk} with an arm not ok, ${x.oneArmOnly} on one arm only`;

/** The plain-text report: lost wins with their causes first, then gains, unmeasured checks and exclusions. */
export function format(result) {
  const name = (c) => `${c.scenario} › ${c.check}`;
  const side = (t) => `wins ${rate(t.wins, t)}, kit ${rate(t.withPasses, t)}, control ${rate(t.withoutPasses, t)}`;
  const lines = [
    "Where the kit stopped helping (with vs without, paired by check ID inside each run)",
    `Source: ${result.source}`,
    `Before: ${result.before.label}${result.before.kitVersions.length ? ` (kit ${result.before.kitVersions.join(", ")})` : ""}`,
    `After: ${result.after.label}${result.after.kitVersions.length ? ` (kit ${result.after.kitVersions.join(", ")})` : ""}`,
    "",
  ];
  const s = result.summary;
  lines.push(`${s.compared} check(s) compared · ${s.winsLost} win(s) lost or shrank (${s.controlCaughtUp} control caught up, ${s.kitNewlyFailing} kit newly failing) · ${s.winsGained} gained`);
  const lost = result.checks.filter((c) => c.change === "win lost" || c.change === "win shrank");
  if (lost.length) {
    lines.push("", "Stopped helping:");
    for (const c of lost) lines.push(`  ${name(c)}: ${c.change}; ${c.causes.join(" and ") || "same pass rates, paired differently"}`, `    before ${side(c.before)}`, `    after  ${side(c.after)}`);
  }
  const gained = result.checks.filter((c) => c.change === "win gained" || c.change === "win grew");
  if (gained.length) {
    lines.push("", "Started helping:");
    for (const c of gained) lines.push(`  ${name(c)}: ${c.change}; before ${side(c.before)} → after ${side(c.after)}`);
  }
  if (result.unmeasured.length) {
    lines.push("", "Not compared (no complete pair on one side):");
    for (const u of result.unmeasured) lines.push(`  ${u.scenario} › ${u.check}: missing from ${u.missingFrom}`);
  }
  lines.push("", `Excluded pairs: before ${excludedText(result.before.excluded)}; after ${excludedText(result.after.excluded)}`);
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
    process.stderr.write(`eval-control-delta: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
