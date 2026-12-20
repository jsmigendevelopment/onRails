#!/usr/bin/env node
// #3099 slice 4 (M1): time from the first to the final slice merge of a sliced change. A parent that has merged all its
// required slices has a span: the hours from its first slice merge to its last. A parent still missing a slice has no
// completion duration and is counted apart, never as zero. Spans are grouped by the window the parent completes in.
// It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/slice-span.mjs [--json] <input.json>
// Input: the compare-windows.mjs input. A merged record of a slice PR also carries
//   "parent": <issue number> and "slices": <the parent's required slice count>, e.g.
//   { "kind": "merged", "number": 41, "at": "2026-12-01T03:00:00Z", "parent": 3099, "slices": 3 }
// Each PR counts once, at its earliest merge (as compare-windows); slice merges outside both windows still set a span.
// More distinct merged PRs than "slices" for one parent is refused.
// The compare-windows report is printed unchanged first (its defaults untouched), then the spans.
// Output holds counts and hours only: no names, titles, paths or identities.
// Exit 0: measured. Exit 1: no parent has completed, so no span was measured. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows, format, parseInput, InputError } from "./compare-windows.mjs";

const USAGE = "usage: slice-span.mjs [--json] <input.json>";
const NAMES = ["before", "after"];
const HOUR_MS = 3600000;

const skipped = (r) => r.replayed === true || r.refused === true || r.status === "refused";
const positive = (n) => Number.isInteger(n) && n >= 1;
const round3 = (n) => Math.round(n * 1000) / 1000;

/** Per PR number: { parent, slices } for a slice PR. A PR or parent given two different values is refused. */
function sliceInfo(repo, i) {
  const info = new Map();
  const parentSlices = new Map();
  (repo.records ?? []).forEach((r, j) => {
    const where = `repositories[${i}].records[${j}]`;
    if (r?.kind !== "merged" || skipped(r)) return;
    if (r.parent === undefined && r.slices === undefined) return;
    if (!positive(r.parent)) throw new InputError(`${where}.parent: expected a positive integer with slices`);
    if (!positive(r.slices)) throw new InputError(`${where}.slices: expected a positive integer with parent`);
    const seen = info.get(r.number);
    if (seen && (seen.parent !== r.parent || seen.slices !== r.slices)) {
      throw new InputError(`${where}: PR is given another parent or slice count in an earlier record`);
    }
    if (parentSlices.has(r.parent) && parentSlices.get(r.parent) !== r.slices) {
      throw new InputError(`${where}.slices: the parent has another slice count in an earlier record`);
    }
    parentSlices.set(r.parent, r.slices);
    info.set(r.number, { parent: r.parent, slices: r.slices });
  });
  return info;
}

/** Every parent: completion instant and span in hours, or null for both while a required slice is unmerged. */
function parentsOf(parsed, infos) {
  const parents = [];
  parsed.repos.forEach((repo, i) => {
    const byParent = new Map();
    for (const [number, at] of repo.merges) {
      const info = infos[i].get(number);
      if (!info) continue;
      if (!byParent.has(info.parent)) byParent.set(info.parent, { required: info.slices, merges: [] });
      byParent.get(info.parent).merges.push(at);
    }
    for (const p of byParent.values()) {
      if (p.merges.length > p.required) {
        throw new InputError(`repositories[${i}]: a parent has more merged slice PRs than its slice count`);
      }
      const done = p.merges.length === p.required;
      const first = Math.min(...p.merges);
      const last = Math.max(...p.merges);
      parents.push({ completedAt: done ? last : null, spanHours: done ? round3((last - first) / HOUR_MS) : null });
    }
  });
  return parents;
}

/** Count, minimum, median and maximum of a list of spans in hours; null statistics for an empty list. */
function stats(spans) {
  const s = [...spans].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return { completed: 0, minHours: null, medianHours: null, maxHours: null };
  const median = n % 2 === 1 ? s[(n - 1) / 2] : round3((s[n / 2 - 1] + s[n / 2]) / 2);
  return { completed: n, minHours: s[0], medianHours: median, maxHours: s[n - 1] };
}

/** The compare-windows result, completed spans overall and per completion window, and parents with no duration. */
export function sliceSpan(input) {
  const windows = compareWindows(input);
  const parsed = parseInput(input);
  const parents = parentsOf(parsed, input.repositories.map(sliceInfo));
  const done = parents.filter((p) => p.completedAt !== null);
  const byWindow = {};
  for (const n of NAMES) {
    const w = parsed.windows[n];
    byWindow[n] = stats(done.filter((p) => p.completedAt >= w.start && p.completedAt < w.end).map((p) => p.spanHours));
  }
  return {
    windows,
    overall: stats(done.map((p) => p.spanHours)),
    byWindow,
    parents: { total: parents.length, completed: done.length, noDuration: parents.length - done.length },
    measured: done.length > 0,
  };
}

const hours = (n) => (n === null ? "none" : `${n} h`);
const statLine = (s) => `${s.completed} completed; span min ${hours(s.minHours)}, median ${hours(s.medianHours)}, max ${hours(s.maxHours)}`;

/** Plain-text report: the compare-windows report unchanged, then first-to-final slice spans. */
export function formatSliceSpan(result) {
  const lines = [format(result.windows).trimEnd()];
  lines.push("first to final slice merge:");
  lines.push(`  overall: ${statLine(result.overall)}`);
  for (const n of NAMES) lines.push(`  completed in ${n}: ${statLine(result.byWindow[n])}`);
  lines.push(`parents without a completion duration (a slice not merged): ${result.parents.noDuration} of ${result.parents.total}`);
  if (!result.measured) lines.push("nothing measured: no parent has merged all its slices");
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
    if (!input || typeof input !== "object" || !Array.isArray(input.repositories)) throw new InputError("repositories: expected an array");
    const result = sliceSpan(input);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatSliceSpan(result));
    return result.measured ? 0 : 1;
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
