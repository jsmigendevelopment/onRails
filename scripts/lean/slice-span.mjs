#!/usr/bin/env node
// #3099 slice 4 (M1): time from a sliced issue's first slice merge to its final one. A parent is complete when all
// of its slices have merged; its span is final merge minus first merge, in hours. A parent still missing a slice has
// no completion duration: it is counted apart with its merged and required slices, never given a partial span.
// It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/slice-span.mjs [--json] <input.json>
// Input: the compare-windows.mjs / slice-matched.mjs input. A merged record of a slice PR also carries
//   "parent": <issue number> and "slices": <the parent's slice count>, e.g.
//   { "kind": "merged", "number": 41, "at": "2026-12-01T03:00:00Z", "parent": 3099, "slices": 3 }
// Merged records without them are ordinary PRs and are left out. Each PR counts once, at its earliest merge; replayed
// and refused records count for nothing (compare-windows.mjs rules). A completed parent is also placed in the window
// ("before", "after" or "neither") that holds its final merge.
// Output holds counts and hours only: no names, titles, numbers, paths or identities.
// Exit 0: at least one completed span. Exit 1: no parent completed, so no span was measured. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseInput, InputError } from "./compare-windows.mjs";

const USAGE = "usage: slice-span.mjs [--json] <input.json>";
const NAMES = ["before", "after"];
const HOUR_MS = 3600000;

const skipped = (r) => r.replayed === true || r.refused === true || r.status === "refused";
const positive = (n) => Number.isInteger(n) && n >= 1;
const round3 = (n) => Math.round(n * 1000) / 1000;

/** Per repository: parent -> { slices, prs: Set of PR numbers }. Conflicting parent or slice counts are refused. */
function parents(repo, i) {
  const byParent = new Map();
  const prParent = new Map();
  repo.records.forEach((r, j) => {
    const where = `repositories[${i}].records[${j}]`;
    if (r?.kind !== "merged" || skipped(r)) return;
    if (r.parent === undefined && r.slices === undefined) return;
    if (!positive(r.parent)) throw new InputError(`${where}.parent: expected a positive integer with slices`);
    if (!positive(r.slices)) throw new InputError(`${where}.slices: expected a positive integer with parent`);
    if (prParent.has(r.number) && prParent.get(r.number) !== r.parent) {
      throw new InputError(`${where}: PR is given another parent in an earlier record`);
    }
    prParent.set(r.number, r.parent);
    const p = byParent.get(r.parent) ?? { slices: r.slices, prs: new Set() };
    if (p.slices !== r.slices) throw new InputError(`${where}.slices: the parent has another slice count in an earlier record`);
    p.prs.add(r.number);
    if (p.prs.size > p.slices) throw new InputError(`${where}: the parent has more merged slice PRs than its slice count`);
    byParent.set(r.parent, p);
  });
  return byParent;
}

/** Count, median, mean, min and max of a list of hours; nulls when the list is empty. */
function stats(hours) {
  const sorted = [...hours].sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) return { count: 0, medianHours: null, meanHours: null, minHours: null, maxHours: null };
  const mid = Math.floor(n / 2);
  const median = n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return {
    count: n,
    medianHours: round3(median),
    meanHours: round3(sorted.reduce((s, h) => s + h, 0) / n),
    minHours: round3(sorted[0]),
    maxHours: round3(sorted[n - 1]),
  };
}

/** Completed spans (overall and by the window of the final merge) and incomplete parents, as aggregates only. */
export function sliceSpan(input) {
  const { windows, repos } = parseInput(input);
  const spans = [];
  const byWindow = { before: [], after: [], neither: [] };
  const incomplete = { parents: 0, mergedSlices: 0, requiredSlices: 0 };
  repos.forEach((repo, i) => {
    for (const p of parents(input.repositories[i], i).values()) {
      const times = [...p.prs].map((n) => repo.merges.get(n));
      if (p.prs.size < p.slices) {
        incomplete.parents += 1;
        incomplete.mergedSlices += p.prs.size;
        incomplete.requiredSlices += p.slices;
        continue;
      }
      const first = Math.min(...times);
      const final = Math.max(...times);
      const hours = (final - first) / HOUR_MS;
      spans.push(hours);
      const name = NAMES.find((n) => final >= windows[n].start && final < windows[n].end) ?? "neither";
      byWindow[name].push(hours);
    }
  });
  return {
    completed: { ...stats(spans), spansHours: [...spans].sort((a, b) => a - b).map(round3) },
    byFinalMergeWindow: Object.fromEntries(Object.entries(byWindow).map(([n, h]) => [n, stats(h)])),
    incomplete,
    parents: spans.length + incomplete.parents,
  };
}

const hrs = (h) => (h === null ? "n/a" : `${h} h`);

/** Plain-text report of sliceSpan's result. */
export function formatSliceSpan(result) {
  const c = result.completed;
  const lines = [`sliced parents: ${result.parents} (${c.count} completed, ${result.incomplete.parents} incomplete)`];
  if (c.count === 0) lines.push("completed span: no parent completed; no span measured");
  else lines.push(`completed span (first to final slice merge): median ${hrs(c.medianHours)}, mean ${hrs(c.meanHours)}, min ${hrs(c.minHours)}, max ${hrs(c.maxHours)}`);
  for (const [name, s] of Object.entries(result.byFinalMergeWindow)) {
    lines.push(`  final merge ${name}: ${s.count} completed, median ${hrs(s.medianHours)}`);
  }
  const inc = result.incomplete;
  lines.push(`incomplete (no completion duration): ${inc.parents} parents, ${inc.mergedSlices} of ${inc.requiredSlices} slices merged`);
  return `${lines.join("\n")}\n`;
}

const isInputError = (error) => error instanceof InputError || error?.constructor?.name === "InputError" || error instanceof SyntaxError || error?.code === "ENOENT";

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const input = JSON.parse(readFileSync(files[0], "utf8"));
    if (!input || typeof input !== "object") throw new InputError("input: expected an object");
    const result = sliceSpan(input);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatSliceSpan(result));
    return result.completed.count === 0 ? 1 : 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`slice-span: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
