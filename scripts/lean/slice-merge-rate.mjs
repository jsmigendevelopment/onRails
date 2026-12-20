#!/usr/bin/env node
// #3099 slice 1 (M1): sliced and whole-issue merge rates on the two measured release days. A sliced issue lands as
// several PRs, so its merges inflate the daily PR count; this splits each day's merges into slice PRs and ordinary
// (whole-issue) PRs, and shows the distinct parent issues of the slice PRs separately. It reads only its input file.
//   node scripts/lean/slice-merge-rate.mjs [--json] <input.json>
// Input: the release-days.mjs input, { "release": "<ISO UTC>", "repositories": [ ...as compare-windows.mjs... ] }.
// A merged record of a slice PR also carries "parent": <issue number> ("slices": <count> is accepted and ignored), e.g.
//   { "kind": "merged", "number": 41, "at": "2026-12-02T03:00:00Z", "parent": 3099 }
// A merged record without "parent" is an ordinary PR. The release-days report is printed unchanged first (its defaults
// untouched), then the split. Slice merges plus ordinary merges equal the release-days merges on each day.
// Output holds counts and rates only: no names, titles, paths or identities.
// Exit 0: measured. Exit 1: no merged PR on either day, so nothing was measured. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseInput, InputError } from "./compare-windows.mjs";
import { releaseDays, releaseWindows, formatRelease } from "./release-days.mjs";

const USAGE = "usage: slice-merge-rate.mjs [--json] <input.json>";
const NAMES = ["before", "after"];
const HOURS = 24;

const skipped = (r) => r.replayed === true || r.refused === true || r.status === "refused";
const positive = (n) => Number.isInteger(n) && n >= 1;
const round3 = (n) => Math.round(n * 1000) / 1000;

/** Per PR number: its parent issue, for slice PRs. The same PR given two parents is refused. */
function parents(repo, i) {
  const parentOf = new Map();
  (repo?.records ?? []).forEach((r, j) => {
    const where = `repositories[${i}].records[${j}]`;
    if (r?.kind !== "merged" || skipped(r) || r.parent === undefined) return;
    if (!positive(r.parent)) throw new InputError(`${where}.parent: expected a positive integer`);
    if (r.slices !== undefined && !positive(r.slices)) throw new InputError(`${where}.slices: expected a positive integer`);
    if (parentOf.has(r.number) && parentOf.get(r.number) !== r.parent) {
      throw new InputError(`${where}.parent: the PR has another parent in an earlier record`);
    }
    parentOf.set(r.number, r.parent);
  });
  return parentOf;
}

const counts = (slicePrs, parentSet, ordinaryPrs) => ({
  prs: slicePrs + ordinaryPrs,
  slicePrs,
  ordinaryPrs,
  parents: parentSet.size,
  slicePrsPerHour: round3(slicePrs / HOURS),
  ordinaryPrsPerHour: round3(ordinaryPrs / HOURS),
  parentsPerHour: round3(parentSet.size / HOURS),
});

/** The release-days result, plus each day's merges split into slice and ordinary PRs, with distinct parents. */
export function sliceMergeRate(input) {
  const release = releaseDays(input);
  const windowed = releaseWindows(input);
  const { windows, repos } = parseInput(windowed);
  const parentOfs = windowed.repositories.map(parents);
  const tally = Object.fromEntries(NAMES.map((n) => [n, { slice: 0, ordinary: 0, parents: new Set() }]));
  const allParents = new Set();
  repos.forEach((repo, i) => {
    for (const [number, at] of repo.merges) {
      const name = NAMES.find((n) => at >= windows[n].start && at < windows[n].end);
      if (!name) continue;
      const parent = parentOfs[i].get(number);
      if (parent === undefined) {
        tally[name].ordinary += 1;
        continue;
      }
      tally[name].slice += 1;
      tally[name].parents.add(`${i}:${parent}`);
      allParents.add(`${i}:${parent}`);
    }
  });
  const split = Object.fromEntries(NAMES.map((n) => [n, counts(tally[n].slice, tally[n].parents, tally[n].ordinary)]));
  const total = {
    prs: split.before.prs + split.after.prs,
    slicePrs: split.before.slicePrs + split.after.slicePrs,
    ordinaryPrs: split.before.ordinaryPrs + split.after.ordinaryPrs,
    parents: allParents.size,
  };
  return { releaseDays: release, hours: HOURS, ...split, total, measured: total.prs > 0 };
}

/** Plain-text report: the release-days report unchanged, then the slice and ordinary split per day. */
export function formatSliceMergeRate(result) {
  const lines = [formatRelease(result.releaseDays).trimEnd()];
  for (const n of NAMES) {
    const d = result[n];
    lines.push(
      `${n} split: ${d.prs} PRs over ${result.hours} hours = ${d.slicePrs} slice PRs (${d.slicePrsPerHour}/hour) + ${d.ordinaryPrs} ordinary PRs (${d.ordinaryPrsPerHour}/hour); distinct parents ${d.parents}`,
    );
  }
  const t = result.total;
  lines.push(`total split (both days): ${t.prs} PRs = ${t.slicePrs} slice PRs + ${t.ordinaryPrs} ordinary PRs; distinct parents ${t.parents}`);
  if (!result.measured) lines.push("not measured: no merged PR on either day");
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
