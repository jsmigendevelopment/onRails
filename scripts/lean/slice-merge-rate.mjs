#!/usr/bin/env node
// #3099 slice 1 (M1): sliced and whole-issue merge rates, kept apart. A day that ships one issue as three slice PRs
// merges three PRs for one piece of work, so this splits each window's merges into slice PRs and ordinary PRs, shows the
// distinct parents behind the slice PRs separately, and reconciles both to the compare-windows merge total.
// It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/slice-merge-rate.mjs [--json] <input.json>
// Input: the compare-windows.mjs input. A merged record of a slice PR also carries
//   "parent": <issue number> and "slices": <the parent's slice count>, e.g.
//   { "kind": "merged", "number": 41, "at": "2026-12-01T03:00:00Z", "parent": 3099, "slices": 3 }
// A merged record without them is an ordinary PR. Each PR counts once, at its earliest merge (as compare-windows).
// #3969 slice 1: a merged record may also carry "covers": [<slice number>, ...], explicit evidence of which of the
// parent's slices it delivered (it needs "parent"; "slices" is then optional). A whole-issue PR covering 1 and 2
// says so: { "kind": "merged", "number": 44, "at": "...", "parent": 3103, "covers": [1, 2] }. Coverage is never
// inferred from a branch name or a parent alone. When any record carries covers, each window also shows the PRs with
// coverage, the distinct slices they covered (per repository and parent) and the repeated contributions: covers of a
// slice an earlier PR in the same window already covered. Each window is counted on its own. Input without covers
// prints exactly as before.
// The compare-windows report is printed unchanged first (its defaults untouched), then the split per window.
// Slice PRs plus ordinary PRs equal the compare-windows merges in each window.
// Output holds counts and rates only: no names, titles, paths or identities.
// Exit 0: measured. Exit 1: no merged PR in either window, so nothing was measured. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows, format, parseInput, InputError } from "./compare-windows.mjs";

const USAGE = "usage: slice-merge-rate.mjs [--json] <input.json>";
const NAMES = ["before", "after"];
const HOURS = 24;

const skipped = (r) => r.replayed === true || r.refused === true || r.status === "refused";
const positive = (n) => Number.isInteger(n) && n >= 1;
const round3 = (n) => Math.round(n * 1000) / 1000;

/** A non-empty list of distinct positive slice numbers, sorted. */
function coverList(covers, where) {
  if (!Array.isArray(covers) || covers.length === 0 || !covers.every(positive)) {
    throw new InputError(`${where}: expected a non-empty array of positive slice numbers`);
  }
  if (new Set(covers).size !== covers.length) throw new InputError(`${where}: a slice number is listed twice`);
  return [...covers].sort((a, b) => a - b);
}

/** Per PR number: { parent, slices } for a slice PR. A PR or parent given two different values is refused. */
function sliceInfo(repo, i) {
  const info = new Map();
  const parentSlices = new Map();
  (repo.records ?? []).forEach((r, j) => {
    const where = `repositories[${i}].records[${j}]`;
    if (r?.kind !== "merged" || skipped(r)) return;
    if (r.parent === undefined && r.slices === undefined && r.covers === undefined) return;
    const covers = r.covers === undefined ? undefined : coverList(r.covers, `${where}.covers`);
    if (!positive(r.parent)) throw new InputError(`${where}.parent: expected a positive integer with ${covers ? "covers" : "slices"}`);
    if (!(covers && r.slices === undefined) && !positive(r.slices)) throw new InputError(`${where}.slices: expected a positive integer with parent`);
    if (covers && r.slices !== undefined && covers.some((c) => c > r.slices)) {
      throw new InputError(`${where}.covers: a slice number is above the parent's slice count`);
    }
    const key = covers ? covers.join(",") : undefined;
    const seen = info.get(r.number);
    if (seen && (seen.parent !== r.parent || seen.slices !== r.slices || seen.key !== key)) {
      throw new InputError(`${where}: PR is given another parent, slice count or coverage in an earlier record`);
    }
    if (r.slices !== undefined) {
      if (parentSlices.has(r.parent) && parentSlices.get(r.parent) !== r.slices) {
        throw new InputError(`${where}.slices: the parent has another slice count in an earlier record`);
      }
      parentSlices.set(r.parent, r.slices);
    }
    info.set(r.number, { parent: r.parent, slices: r.slices, covers, key });
  });
  return info;
}

/** PRs with coverage, distinct slices and repeated contributions, in merge order within one window. */
function coverage(covered) {
  const seen = new Set();
  let contributions = 0;
  for (const pr of covered.sort((a, b) => a.at - b.at)) {
    for (const key of pr.keys) {
      contributions += 1;
      seen.add(key);
    }
  }
  return { prs: covered.length, contributions, distinctSlices: seen.size, repeated: contributions - seen.size };
}

/** The compare-windows result and, per window, merges split into slice PRs and ordinary PRs. */
export function sliceMergeRate(input) {
  const windows = compareWindows(input);
  const parsed = parseInput(input);
  const infos = input.repositories.map(sliceInfo);
  const hasCoverage = infos.some((info) => [...info.values()].some((x) => x.covers));
  const split = {};
  for (const n of NAMES) {
    const w = parsed.windows[n];
    let slicePrs = 0;
    let ordinaryPrs = 0;
    const parents = new Set();
    const covered = [];
    parsed.repos.forEach((repo, i) => {
      for (const [number, at] of repo.merges) {
        if (at < w.start || at >= w.end) continue;
        const info = infos[i].get(number);
        if (!info) {
          ordinaryPrs += 1;
          continue;
        }
        slicePrs += 1;
        parents.add(`${i}:${info.parent}`);
        if (info.covers) covered.push({ at, keys: info.covers.map((c) => `${i}:${info.parent}:${c}`) });
      }
    });
    const merges = slicePrs + ordinaryPrs;
    split[n] = {
      merges,
      slicePrs,
      ordinaryPrs,
      parents: parents.size,
      slicePrsPerHour: round3(slicePrs / HOURS),
      ordinaryPrsPerHour: round3(ordinaryPrs / HOURS),
      reconciles: merges === windows[n].merges,
    };
    if (hasCoverage) split[n].coverage = coverage(covered);
  }
  return { windows, split, measured: NAMES.some((n) => split[n].merges > 0) };
}

/** Plain-text report: the compare-windows report unchanged, then the slice and ordinary split per window. */
export function formatSliceMergeRate(result) {
  const lines = [format(result.windows).trimEnd()];
  lines.push("slice and ordinary merges (24 hours each):");
  for (const n of NAMES) {
    const s = result.split[n];
    lines.push(`  ${n}: slice PRs ${s.slicePrs} (${s.slicePrsPerHour}/hour) from ${s.parents} parents; ordinary PRs ${s.ordinaryPrs} (${s.ordinaryPrsPerHour}/hour); total ${s.merges} of ${result.windows[n].merges} merges${s.reconciles ? "" : " (does not reconcile)"}`);
  }
  if (NAMES.some((n) => result.split[n].coverage)) {
    lines.push("slice coverage (explicit covers only; each window on its own):");
    for (const n of NAMES) {
      const c = result.split[n].coverage;
      lines.push(`  ${n}: ${c.prs} merged PRs with coverage; ${c.distinctSlices} distinct slices; ${c.repeated} repeated contributions`);
    }
  }
  if (!result.measured) lines.push("nothing measured: no merged PR in either window");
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
    const result = sliceMergeRate(input);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatSliceMergeRate(result));
    return result.measured ? 0 : 1;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`slice-merge-rate: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
