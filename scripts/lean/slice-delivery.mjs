#!/usr/bin/env node
// #3099 slice 3 (M1): partial progress versus completion of a sliced change. A slice PR merged on day one counts as a
// day-one PR, but its parent issue is only delivered when its last required slice merges. This keeps both daily PR
// counts intact, reports each parent as completed on exactly one day, and keeps parents not finished by the end of the
// second day apart as incomplete. It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/slice-delivery.mjs [--json] <input.json>
// Input: the matched-days.mjs / compare-windows.mjs input. A merged record of a slice PR also carries
//   "parent": <issue number> and "slices": <the parent's required slice count>, e.g.
//   { "kind": "merged", "number": 41, "at": "2026-12-01T03:00:00Z", "parent": 3099, "slices": 2 }
// A merged record without them is an ordinary PR. Only repositories that cover both days count (as matched-days.mjs);
// the others stay unmeasured and are counted, never named. A parent completes at the merge of its last required
// distinct slice PR; replayed and refused records count for nothing (as compare-windows.mjs).
// The matched-days report is printed unchanged first (its defaults untouched), then the delivery per day.
// Per day: completed + partial = parents with a slice merge that day; slice PRs + ordinary PRs = the matched-days merges.
// Output holds counts only: no names, titles, paths or identities.
// Exit 0: measured. Exit 1: no slice PR merged in either window, so nothing was measured. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows, parseInput, InputError } from "./compare-windows.mjs";
import { matchedDays, formatMatched } from "./matched-days.mjs";

const USAGE = "usage: slice-delivery.mjs [--json] <input.json>";
const NAMES = ["before", "after"];

const skipped = (r) => r.replayed === true || r.refused === true || r.status === "refused";
const positive = (n) => Number.isInteger(n) && n >= 1;

/** Per PR number: { parent, slices }. A PR or parent given two different values is refused. */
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

/** A repository covers both days when compareWindows finds its coverage complete on its own (as matched-days.mjs). */
const coversBoth = (input, repo) => compareWindows({ ...input, repositories: [repo] }).difference.complete;

/** Per parent: required slices and the sorted earliest merge time of each distinct slice PR. */
function parents(repos, infos) {
  const out = new Map();
  repos.forEach((repo, i) => {
    for (const [number, at] of repo.merges) {
      const info = infos[i].get(number);
      if (!info) continue;
      const key = `${i}:${info.parent}`;
      if (!out.has(key)) out.set(key, { slices: info.slices, merges: [], where: `repositories[${repo.index}]` });
      out.get(key).merges.push(at);
    }
  });
  for (const p of out.values()) {
    p.merges.sort((a, b) => a - b);
    if (p.merges.length > p.slices) {
      throw new InputError(`${p.where}: a parent has more merged slice PRs than its slice count`);
    }
    p.completedAt = p.merges.length === p.slices ? p.merges[p.slices - 1] : null;
  }
  return out;
}

/** The unfiltered matched-days result, then per day PR counts and parent delivery, and the incomplete parents. */
export function sliceDelivery(input) {
  const unfiltered = matchedDays(input);
  const kept = input.repositories.filter((repo) => coversBoth(input, repo));
  const infos = kept.map((repo) => sliceInfo(repo, input.repositories.indexOf(repo)));
  const { windows, repos } = parseInput({ ...input, repositories: kept });
  repos.forEach((repo, i) => (repo.index = input.repositories.indexOf(kept[i])));
  const all = parents(repos, infos);
  const inWindow = (at, w) => at >= w.start && at < w.end;

  const days = {};
  for (const n of NAMES) {
    const w = windows[n];
    let slicePrs = 0;
    let ordinaryPrs = 0;
    repos.forEach((repo, i) => {
      for (const [number, at] of repo.merges) {
        if (!inWindow(at, w)) continue;
        if (infos[i].has(number)) slicePrs += 1;
        else ordinaryPrs += 1;
      }
    });
    let touched = 0;
    let completed = 0;
    for (const p of all.values()) {
      if (!p.merges.some((at) => inWindow(at, w))) continue;
      touched += 1;
      if (p.completedAt !== null && inWindow(p.completedAt, w)) completed += 1;
    }
    days[n] = { prs: slicePrs + ordinaryPrs, slicePrs, ordinaryPrs, parents: touched, completed, partial: touched - completed };
  }

  // Parents with a slice merge in either window; incomplete when not finished by the end of the second day.
  const measured = [...all.values()].filter((p) => p.merges.some((at) => NAMES.some((n) => inWindow(at, windows[n]))));
  const open = measured.filter((p) => p.completedAt === null || p.completedAt >= windows.after.end);
  const incomplete = {
    parents: open.length,
    mergedSlices: open.reduce((sum, p) => sum + p.merges.filter((at) => at < windows.after.end).length, 0),
    requiredSlices: open.reduce((sum, p) => sum + p.slices, 0),
  };
  return { matchedDays: unfiltered, parents: measured.length, days, incomplete };
}

/** Plain-text report: the matched-days report unchanged, then the delivery per day and the incomplete parents. */
export function formatSliceDelivery(result) {
  const lines = [formatMatched(result.matchedDays).trimEnd()];
  if (result.parents === 0) {
    lines.push("slice delivery: no slice PR merged on either day; nothing to measure");
    return `${lines.join("\n")}\n`;
  }
  lines.push(`slice delivery (matched repositories; ${result.parents} parents with a slice merge):`);
  for (const n of NAMES) {
    const d = result.days[n];
    lines.push(`  ${n}: PRs ${d.prs} (slice ${d.slicePrs}, ordinary ${d.ordinaryPrs}); parents ${d.parents}: completed ${d.completed}, partial ${d.partial}`);
  }
  const i = result.incomplete;
  lines.push(`incomplete parents: ${i.parents} (${i.mergedSlices} of ${i.requiredSlices} required slices merged)`);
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
    return result.parents === 0 ? 1 : 0;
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
