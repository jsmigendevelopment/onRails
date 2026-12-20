#!/usr/bin/env node
// #3293 slice 2 (for #2481, #2482): before an eval is cited as evidence for a kept rule, separate a kit change from a
// model or client change. Every observation in two saved results files is grouped by scenario, model and
// claudeCodeVersion; a group pairs directly only with the other file's group of the same three. Everything else is
// listed apart, with the reason: the scenario is on one side only, the model or the client changed, or one is unknown.
// A client change alone prevents a direct pairing. An unknown model or client version never counts as equal.
//   node scripts/lean/eval-model-pairs.mjs [--json] <before.json> <after.json>
//   e.g. node scripts/lean/eval-model-pairs.mjs --json evals/results/2026-12-01-m-0.8.json evals/results/2026-12-08-m-0.9.json
// Each file is the { runs } file evals/run.mjs appends to. Every run in it is read, and each repeat through runsOf() is
// one observation. Its model is the run's (run.model). Its client is the version its arms recorded
// (arm.claudeCodeVersion), else the run's (run.claudeCodeVersion); arms of one repeat that disagree leave it unknown.
// It only reads the two files: no model, no network, no other files. It never changes a verdict, and these are eval
// outcomes only, kept apart from the 24-hour production samples in docs/lean-core.md. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runsOf } from "../../evals/lib/report.mjs";

const USAGE = "usage: eval-model-pairs.mjs [--json] <before.json> <after.json>";
const SIDES = ["before", "after"];

export class InputError extends Error {}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** A recorded string field, or null when it is absent. Throws on any other type. */
function stringOf(v, where) {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || !v) throw new InputError(`${where} is not a string`);
  return v;
}

/** One repeat's client version: what its arms recorded, else the run's. */
function clientOf(run, entryClient, where) {
  const arms = isObject(run.arms) ? Object.entries(run.arms) : [];
  const versions = new Set();
  for (const [name, arm] of arms) {
    const v = isObject(arm) ? stringOf(arm.claudeCodeVersion, `${where}.arms.${name}.claudeCodeVersion`) : null;
    if (v) versions.add(v);
  }
  if (versions.size > 1) return { client: null, clientSource: "mixed" };
  if (versions.size === 1) return { client: [...versions][0], clientSource: "arm" };
  return entryClient ? { client: entryClient, clientSource: "run" } : { client: null, clientSource: "none" };
}

/** Every observation in one results file: one per repeat of each scenario, with its model, client and verdict. */
function observations(file, side) {
  if (!isObject(file) || !Array.isArray(file.runs)) throw new InputError(`${side}: runs is not a list`);
  const list = [];
  file.runs.forEach((entry, i) => {
    if (!isObject(entry) || !Array.isArray(entry.scenarios)) throw new InputError(`${side}: runs[${i}].scenarios is not a list`);
    const model = stringOf(entry.model, `${side}: runs[${i}].model`);
    const entryClient = stringOf(entry.claudeCodeVersion, `${side}: runs[${i}].claudeCodeVersion`);
    entry.scenarios.forEach((s, j) => {
      const where = `${side}: runs[${i}].scenarios[${j}]`;
      if (!isObject(s) || typeof s.name !== "string" || !s.name) throw new InputError(`${where}.name is not a string`);
      if (s.runs !== undefined && !Array.isArray(s.runs)) throw new InputError(`${where}.runs is not a list`);
      runsOf(s).forEach((run, k) => {
        const at = s.runs ? `${where}.runs[${k}]` : where;
        if (!isObject(run)) throw new InputError(`${at} is not an object`);
        list.push({ scenario: s.name, model, ...clientOf(run, entryClient, at), verdict: run.verdict ?? null, run: i });
      });
    });
  });
  return list;
}

const keyOf = (o) => JSON.stringify([o.scenario, o.model, o.client]);

/** Observations grouped by scenario, model and client, in a stable order. */
function groups(list) {
  const byKey = new Map();
  for (const o of list) {
    const g = byKey.get(keyOf(o)) ?? { scenario: o.scenario, model: o.model, claudeCodeVersion: o.client, observations: 0, verdicts: [], clientSources: new Set() };
    g.observations += 1;
    g.verdicts.push(o.verdict);
    g.clientSources.add(o.clientSource);
    byKey.set(keyOf(o), g);
  }
  return [...byKey.values()]
    .map(({ clientSources, ...g }) => ({ ...g, clientSources: [...clientSources].sort() }))
    .sort((a, b) => cmp(a.scenario, b.scenario) || cmp(a.model, b.model) || cmp(a.claudeCodeVersion, b.claudeCodeVersion));
}

const cmp = (a, b) => (a === null) - (b === null) || (a === null ? 0 : a < b ? -1 : a > b ? 1 : 0);
const known = (g) => g.model !== null && g.claudeCodeVersion !== null;

/** Why a group pairs with none on the other side: the differences to its closest counterpart(s). */
function reasonsFor(g, counterparts) {
  if (!counterparts.length) return ["scenario on one side only"];
  const diffs = counterparts.map((h) => {
    const d = [];
    if (g.model === null || h.model === null) d.push("model unknown");
    else if (g.model !== h.model) d.push("model changed");
    if (g.claudeCodeVersion === null || h.claudeCodeVersion === null) d.push("client unknown");
    else if (g.claudeCodeVersion !== h.claudeCodeVersion) d.push("client changed");
    return d;
  });
  const fewest = Math.min(...diffs.map((d) => d.length));
  const order = ["model changed", "model unknown", "client changed", "client unknown"];
  return order.filter((r) => diffs.some((d) => d.length === fewest && d.includes(r)));
}

/** Groups that pair directly, and those that don't with the reason. Throws InputError on bad input. */
export function evalModelPairs(beforeFile, afterFile) {
  const sides = { before: groups(observations(beforeFile, "before")), after: groups(observations(afterFile, "after")) };
  const comparable = [];
  const unmatched = [];
  const matched = new Set();
  for (const b of sides.before) {
    const a = known(b) && sides.after.find((h) => h.scenario === b.scenario && h.model === b.model && h.claudeCodeVersion === b.claudeCodeVersion);
    if (!a) continue;
    matched.add(b).add(a);
    comparable.push({
      scenario: b.scenario, model: b.model, claudeCodeVersion: b.claudeCodeVersion,
      before: { observations: b.observations, verdicts: b.verdicts },
      after: { observations: a.observations, verdicts: a.verdicts },
    });
  }
  for (const side of SIDES) {
    const other = sides[side === "before" ? "after" : "before"];
    for (const g of sides[side]) {
      if (matched.has(g)) continue;
      const reasons = reasonsFor(g, other.filter((h) => h.scenario === g.scenario));
      unmatched.push({ side, ...g, reasons });
    }
  }
  const scenarios = [...new Set([...sides.before, ...sides.after].map((g) => g.scenario))].sort();
  const paired = new Set(comparable.map((c) => c.scenario));
  return {
    comparable,
    unmatched,
    totals: {
      groups: { before: sides.before.length, after: sides.after.length },
      comparable: comparable.length,
      unmatched: { before: unmatched.filter((u) => u.side === "before").length, after: unmatched.filter((u) => u.side === "after").length },
      scenarios: scenarios.length,
      scenariosPaired: paired.size,
      scenariosUnpaired: scenarios.filter((s) => !paired.has(s)),
    },
  };
}

const show = (v) => v ?? "unknown";

/** Plain-text report: the comparable groups, then the unmatched ones, then the totals. */
export function format(result) {
  const lines = ["comparable (same scenario, model and client):"];
  if (!result.comparable.length) lines.push("  none");
  for (const c of result.comparable) {
    lines.push(`  ${c.scenario} · ${c.model} · client ${c.claudeCodeVersion}: before ${c.before.observations} (${c.before.verdicts.join(", ")}), `
      + `after ${c.after.observations} (${c.after.verdicts.join(", ")})`);
  }
  lines.push("unmatched (not a direct pairing):");
  if (!result.unmatched.length) lines.push("  none");
  for (const u of result.unmatched) {
    lines.push(`  ${u.side} ${u.scenario} · ${show(u.model)} · client ${show(u.claudeCodeVersion)}: ${u.observations} observation(s); ${u.reasons.join(", ")}`);
  }
  const t = result.totals;
  lines.push(`groups before ${t.groups.before}, after ${t.groups.after}: comparable ${t.comparable}, `
    + `unmatched before ${t.unmatched.before}, after ${t.unmatched.after}; scenarios paired ${t.scenariosPaired} of ${t.scenarios}`);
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
    const result = evalModelPairs(before, after);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`eval-model-pairs: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
