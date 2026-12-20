#!/usr/bin/env node
// #3099 slice 3 (M1): partial progress apart from completion of a sliced change. A slice PR counts as a merged PR on
// the day it merges, but its parent issue is delivered only when its last required slice merges. So when two slices
// land on opposite sides of the release instant, both days keep their PR counts while only day two completes the parent,
// and parents still missing a slice are reported separately. It reads only its input file: no network, no logs.
//   node scripts/lean/slice-delivery.mjs [--json] <input.json>
// Input: the compare-windows.mjs input. A merged record of a slice PR also carries
//   "parent": <issue number> and "slices": <the parent's required slice count>, e.g.
//   { "kind": "merged", "number": 41, "at": "2026-12-01T03:00:00Z", "parent": 3099, "slices": 3 }
// A parent completes at the earliest merge of its last distinct slice PR, once all "slices" PRs have merged.
// More distinct merged PRs than "slices" for one parent is refused. Each PR counts once, at its earliest merge.
// The compare-windows report is printed unchanged first (its defaults untouched), then deliveries per window.
// Output holds counts only: no names, titles, paths or identities.
// Exit 0: measured. Exit 1: no slice PR merged in either window, so nothing was measured. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows, format, parseInput, InputError } from "./compare-windows.mjs";

const USAGE = "usage: slice-delivery.mjs [--json] <input.json>";
const NAMES = ["before", "after"];

const skipped = (r) => r.replayed === true || r.refused === true || r.status === "refused";
const positive = (n) => Number.isInteger(n) && n >= 1;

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

/** Every parent with its required count, merge instants of its distinct slice PRs, and completion instant or null. */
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
      p.completedAt = p.merges.length === p.required ? Math.max(...p.merges) : null;
      parents.push(p);
    }
  });
  return parents;
}

const inWindow = (at, w) => at >= w.start && at < w.end;

/** The compare-windows result, slice PRs and parent completions per window, and parents still incomplete. */
export function sliceDelivery(input) {
  const windows = compareWindows(input);
  const parsed = parseInput(input);
  const infos = input.repositories.map(sliceInfo);
  const parents = parentsOf(parsed, infos);
  const days = {};
  for (const n of NAMES) {
    const w = parsed.windows[n];
    const slicePrs = parents.reduce((sum, p) => sum + p.merges.filter((at) => inWindow(at, w)).length, 0);
    days[n] = {
      merges: windows[n].merges,
      slicePrs,
      ordinaryPrs: windows[n].merges - slicePrs,
      completedParents: parents.filter((p) => p.completedAt !== null && inWindow(p.completedAt, w)).length,
      // Started by the window's end (a slice merged before it ends) but not complete by then.
      inProgressAtEnd: parents.filter((p) => p.merges.some((at) => at < w.end) && (p.completedAt === null || p.completedAt >= w.end)).length,
    };
  }
  const end = parsed.windows.after.end;
  const complete = parents.filter((p) => p.completedAt !== null && p.completedAt < end).length;
  const measured = NAMES.some((n) => days[n].slicePrs > 0);
  return { windows, days, parents: { total: parents.length, complete, incomplete: parents.length - complete }, measured };
}

/** Plain-text report: the compare-windows report unchanged, then PRs and parent completions per window. */
export function formatSliceDelivery(result) {
  const lines = [format(result.windows).trimEnd()];
  lines.push("slice delivery:");
  for (const n of NAMES) {
    const d = result.days[n];
    lines.push(`  ${n}: merged PRs ${d.merges} (slice ${d.slicePrs}, ordinary ${d.ordinaryPrs}); parents completed ${d.completedParents}; parents in progress at the end ${d.inProgressAtEnd}`);
  }
  const p = result.parents;
  lines.push(`parents by the end of after: ${p.complete} complete, ${p.incomplete} incomplete, of ${p.total}`);
  if (!result.measured) lines.push("nothing measured: no slice PR merged in either window");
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
    const result = sliceDelivery(input);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatSliceDelivery(result));
    return result.measured ? 0 : 1;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`slice-delivery: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
