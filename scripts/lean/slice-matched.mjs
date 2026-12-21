#!/usr/bin/env node
// #3099 slice 5 (M1): throughput for the same slice counts on both days. A day with an extra five-slice feature merges
// more PRs for that reason alone, so this compares only the slice-count groups present in both windows, over the
// repositories that cover both days, and shows what it left out beside the unfiltered matched-days totals.
// It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/slice-matched.mjs [--json] <input.json>
// Input: the matched-days.mjs / compare-windows.mjs input. A merged record of a slice PR also carries
//   "parent": <issue number> and "slices": <the parent's slice count>, e.g.
//   { "kind": "merged", "number": 41, "at": "2026-12-01T03:00:00Z", "parent": 3099, "slices": 3 }
// A merged record without them is an ordinary PR: it counts in matched-days but in no slice group.
// The matched-days report is printed unchanged first (its defaults untouched), then the slice groups, the common-size
// comparison and the excluded volume. Common-size merges plus excluded merges equal the matched-days merges per day.
// #3969 slice 4: a slice PR may also carry "covers": [<slice numbers it delivers>], explicit evidence of which of the
//   parent's slices it covers, e.g. one whole PR { ..., "parent": 3103, "slices": 3, "covers": [1, 2, 3] }.
//   A feature completes in the window where the last of its required slices 1..slices is first covered; a slice number
//   covered again later is a repeated contribution, never new work. A slice PR without "covers" is unknown coverage:
//   it still counts in the PR groups above, but is left out of the feature comparison (a branch name, or a whole PR,
//   is never taken to deliver every slice). Each repository is counted on its own. The feature section appears only
//   when some record carries "covers", so inputs without coverage data report exactly as before.
// Output holds counts and rates only: no names, titles, paths or identities.
// Exit 0: compared. Exit 1: no slice count is present on both days, so nothing was compared. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows, format, parseInput, InputError } from "./compare-windows.mjs";
import { matchedDays, formatMatched } from "./matched-days.mjs";

const USAGE = "usage: slice-matched.mjs [--json] <input.json>";
const NAMES = ["before", "after"];

const skipped = (r) => r.replayed === true || r.refused === true || r.status === "refused";
const positive = (n) => Number.isInteger(n) && n >= 1;

/** The sorted covered slice numbers, or null when the record gives none. Each must be one of the parent's 1..slices. */
function coversOf(r, where) {
  if (r.covers === undefined) return null;
  const c = r.covers;
  if (!Array.isArray(c) || c.length === 0) throw new InputError(`${where}.covers: expected a non-empty array of slice numbers`);
  if (!c.every((n) => positive(n) && n <= r.slices)) throw new InputError(`${where}.covers: expected slice numbers from 1 to slices`);
  if (new Set(c).size !== c.length) throw new InputError(`${where}.covers: a slice number is listed twice`);
  return [...c].sort((a, b) => a - b);
}

/** Per PR number: { parent, slices, covers } for a slice PR. Same PR or same parent with two values is refused. */
function sliceInfo(repo, i) {
  const info = new Map();
  const parentSlices = new Map();
  (repo.records ?? []).forEach((r, j) => {
    const where = `repositories[${i}].records[${j}]`;
    if (r?.kind !== "merged" || skipped(r)) return;
    if (r.parent === undefined && r.slices === undefined) {
      if (r.covers !== undefined) throw new InputError(`${where}.covers: expected parent and slices with covers`);
      return;
    }
    if (!positive(r.parent)) throw new InputError(`${where}.parent: expected a positive integer with slices`);
    if (!positive(r.slices)) throw new InputError(`${where}.slices: expected a positive integer with parent`);
    const covers = coversOf(r, where);
    const seen = info.get(r.number);
    if (seen && (seen.parent !== r.parent || seen.slices !== r.slices)) {
      throw new InputError(`${where}: PR is given another parent or slice count in an earlier record`);
    }
    if (seen?.covers && covers && seen.covers.join() !== covers.join()) {
      throw new InputError(`${where}.covers: PR is given other slice numbers in an earlier record`);
    }
    if (parentSlices.has(r.parent) && parentSlices.get(r.parent) !== r.slices) {
      throw new InputError(`${where}.slices: the parent has another slice count in an earlier record`);
    }
    parentSlices.set(r.parent, r.slices);
    info.set(r.number, { parent: r.parent, slices: r.slices, covers: covers ?? seen?.covers ?? null });
  });
  return info;
}

/**
 * Feature view from explicit coverage only. Per slice count and window: features completed (the last required slice
 * first covered in that window), PRs with known coverage, new and repeated slice contributions; then the slice counts
 * with a completed feature on both days, and the unknown-coverage slice PRs left out. Null when no record has covers.
 */
function features(input, kept, infos) {
  if (!infos.some((info) => [...info.values()].some((s) => s.covers))) return null;
  const { windows, repos } = parseInput({ ...input, repositories: kept });
  const windowOfAt = (at) => NAMES.find((n) => at >= windows[n].start && at < windows[n].end);
  const blank = () => ({ features: 0, prs: 0, newSlices: 0, repeated: 0 });
  const sizes = new Map();
  const unknown = { before: { prs: 0, parents: new Set() }, after: { prs: 0, parents: new Set() } };
  repos.forEach((repo, i) => {
    const covered = new Map(); // parent -> slice numbers already delivered (in this repository only)
    const prs = [...repo.merges].filter(([number]) => infos[i].has(number)).sort(([a, x], [b, y]) => x - y || a - b);
    for (const [number, at] of prs) {
      const { parent, slices, covers } = infos[i].get(number);
      const name = windowOfAt(at);
      if (!covers) {
        if (name) {
          unknown[name].prs += 1;
          unknown[name].parents.add(`${i}:${parent}`);
        }
        continue;
      }
      const done = covered.get(parent) ?? new Set();
      const wasComplete = done.size === slices;
      const fresh = covers.filter((n) => !done.has(n));
      for (const n of fresh) done.add(n);
      covered.set(parent, done);
      if (!name) continue;
      if (!sizes.has(slices)) sizes.set(slices, { before: blank(), after: blank() });
      const g = sizes.get(slices)[name];
      g.prs += 1;
      g.newSlices += fresh.length;
      g.repeated += covers.length - fresh.length;
      if (!wasComplete && done.size === slices) g.features += 1;
    }
  });
  const rows = [...sizes.entries()]
    .sort(([a], [b]) => a - b)
    .map(([slices, g]) => ({ slices, before: g.before, after: g.after, common: g.before.features > 0 && g.after.features > 0 }));
  const common = rows.filter((r) => r.common);
  const total = (n, key) => common.reduce((sum, r) => sum + r[n][key], 0);
  const comparison = common.length === 0 ? null : {
    slices: common.map((r) => r.slices),
    ...Object.fromEntries(NAMES.map((n) => [n, { features: total(n, "features"), prs: total(n, "prs"), repeated: total(n, "repeated") }])),
  };
  const left = Object.fromEntries(NAMES.map((n) => [n, { prs: unknown[n].prs, parents: unknown[n].parents.size }]));
  return { sizes: rows, comparison, unknown: left };
}

/** A repository covers both days when compareWindows finds its coverage complete on its own (as matched-days.mjs). */
const coversBoth = (input, repo) => compareWindows({ ...input, repositories: [repo] }).difference.complete;

/** Merged PRs and distinct parents per slice count, per window, counted once at each PR's earliest merge. */
function groups(input, kept, infos) {
  const { windows, repos } = parseInput({ ...input, repositories: kept });
  const sizes = new Map();
  const ordinary = { before: 0, after: 0 };
  repos.forEach((repo, i) => {
    for (const [number, at] of repo.merges) {
      const name = NAMES.find((n) => at >= windows[n].start && at < windows[n].end);
      if (!name) continue;
      const info = infos[i].get(number);
      if (!info) {
        ordinary[name] += 1;
        continue;
      }
      if (!sizes.has(info.slices)) sizes.set(info.slices, { before: { prs: 0, parents: new Set() }, after: { prs: 0, parents: new Set() } });
      const g = sizes.get(info.slices)[name];
      g.prs += 1;
      g.parents.add(`${i}:${info.parent}`);
    }
  });
  const rows = [...sizes.entries()]
    .sort(([a], [b]) => a - b)
    .map(([slices, g]) => {
      const row = { slices };
      for (const n of NAMES) row[n] = { prs: g[n].prs, parents: g[n].parents.size };
      row.common = row.before.prs > 0 && row.after.prs > 0;
      return row;
    });
  return { rows, ordinary };
}

/** The unfiltered matched-days result, the slice groups, the common-size comparison and the excluded volume. */
export function sliceMatched(input) {
  const unfiltered = matchedDays(input);
  const kept = input.repositories.filter((repo) => coversBoth(input, repo));
  const infos = kept.map((repo) => sliceInfo(repo, input.repositories.indexOf(repo)));
  const { rows, ordinary } = groups(input, kept, infos);
  const common = rows.filter((r) => r.common).map((r) => r.slices);

  let comparison = null;
  if (common.length > 0) {
    const filtered = kept.map((repo, i) => ({
      ...repo,
      records: repo.records.filter((r) => common.includes(infos[i].get(r?.number)?.slices)),
    }));
    comparison = { slices: common, ...compareWindows({ ...input, repositories: filtered }) };
  }

  const excluded = {};
  for (const n of NAMES) {
    const out = rows.filter((r) => !r.common);
    excluded[n] = {
      merges: unfiltered.matched[n].merges - (comparison?.[n].merges ?? 0),
      slicePrs: out.reduce((sum, r) => sum + r[n].prs, 0),
      parents: out.reduce((sum, r) => sum + r[n].parents, 0),
      ordinaryPrs: ordinary[n],
    };
  }
  const result = { matchedDays: unfiltered, sizes: rows, common: comparison, excluded };
  const feature = features(input, kept, infos);
  if (feature) result.features = feature;
  return result;
}

/** Plain-text report: the matched-days report unchanged, then the slice groups, the common-size view and the exclusions. */
export function formatSliceMatched(result) {
  const lines = [formatMatched(result.matchedDays).trimEnd()];
  lines.push("slice groups (matched repositories; PRs, distinct parents):");
  if (result.sizes.length === 0) lines.push("  none");
  for (const r of result.sizes) {
    lines.push(`  ${r.slices} slices: before ${r.before.prs} PRs, ${r.before.parents} parents; after ${r.after.prs} PRs, ${r.after.parents} parents; ${r.common ? "common" : "excluded"}`);
  }
  if (result.common === null) {
    lines.push("common-size comparison: no slice count is present on both days; nothing to compare");
  } else {
    lines.push(`common-size comparison (${result.common.slices.join(", ")} slices):`);
    lines.push(...format(result.common).trimEnd().split("\n").map((line) => `  ${line}`));
  }
  for (const n of NAMES) {
    const e = result.excluded[n];
    lines.push(`excluded ${n}: merges ${e.merges} of ${result.matchedDays.matched[n].merges} (slice PRs ${e.slicePrs} from ${e.parents} parents, ordinary PRs ${e.ordinaryPrs})`);
  }
  const f = result.features;
  if (f) {
    lines.push("slice features (explicit coverage; completed features, PRs, new slices, repeated slices):");
    if (f.sizes.length === 0) lines.push("  none");
    const day = (w) => `${w.features} features, ${w.prs} PRs, ${w.newSlices} new, ${w.repeated} repeated`;
    for (const r of f.sizes) lines.push(`  ${r.slices} slices: before ${day(r.before)}; after ${day(r.after)}; ${r.common ? "common" : "excluded"}`);
    if (f.comparison === null) {
      lines.push("feature comparison: no slice count has a completed feature on both days; nothing to compare");
    } else {
      const side = (w) => `${w.features} features from ${w.prs} PRs, ${w.repeated} repeated`;
      lines.push(`feature comparison (${f.comparison.slices.join(", ")} slices): before ${side(f.comparison.before)}; after ${side(f.comparison.after)}`);
    }
    for (const n of NAMES) {
      lines.push(`unknown coverage ${n}: ${f.unknown[n].prs} slice PRs from ${f.unknown[n].parents} parents, left out of the feature comparison`);
    }
  }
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
    const result = sliceMatched(input);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatSliceMatched(result));
    return result.common === null ? 1 : 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`slice-matched: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
