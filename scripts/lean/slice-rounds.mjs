#!/usr/bin/env node
// #3099 slice 2 (M1): fix rounds per merged slice. Each slice PR is its own PR, so sibling slices of one parent that
// both ran a round with the same round id both count, and a replayed round counts for nothing (compare-windows.mjs
// counting, unchanged). It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/slice-rounds.mjs [--json] <input.json>
// Input: the compare-windows.mjs input. A merged record of a slice PR also carries "parent": <issue number> (and,
// optionally, "slices": <the parent's slice count>, as slice-matched.mjs reads it), e.g.
//   { "kind": "merged", "number": 41, "at": "2026-12-01T03:00:00Z", "parent": 3099 }
// A merged record without "parent" is an ordinary PR: it is counted beside the slices, never in them.
// Per window: merged slice PRs, their completed fix rounds, rounds per merged slice, distinct parents, the slices by
// 0 / 1 / 2 / more than 2 rounds, the ordinary PRs, and the repositories whose observed span misses the window.
// A window with no merged slice has no rate (null), never 0. Output holds counts and rates only: no names, titles,
// paths or identities.
// Exit 0: at least one merged slice was counted. Exit 1: no merged slice in either window, so nothing was measured.
// Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InputError, parseInput } from "./compare-windows.mjs";

const USAGE = "usage: slice-rounds.mjs [--json] <input.json>";
const NAMES = ["before", "after"];
const GROUPS = ["zero", "one", "two", "moreThanTwo"];
const LABELS = { zero: "0 rounds", one: "1 round", two: "2 rounds", moreThanTwo: "more than 2 rounds" };

const skipped = (r) => r.replayed === true || r.refused === true || r.status === "refused";
const positive = (n) => Number.isInteger(n) && n >= 1;
const round3 = (n) => Math.round(n * 1000) / 1000;
const covers = (observed, w) => observed !== null && observed.start <= w.start && observed.end >= w.end;

/** Per PR number: its parent issue. A PR given two parents is refused. Records are already validated by parseInput. */
function parents(repo, i) {
  const byNumber = new Map();
  repo.records.forEach((r, j) => {
    if (r.kind !== "merged" || skipped(r) || r.parent === undefined) return;
    const where = `repositories[${i}].records[${j}]`;
    if (!positive(r.parent)) throw new InputError(`${where}.parent: expected a positive integer`);
    if (r.slices !== undefined && !positive(r.slices)) throw new InputError(`${where}.slices: expected a positive integer`);
    if (byNumber.has(r.number) && byNumber.get(r.number) !== r.parent) {
      throw new InputError(`${where}.parent: the PR has another parent in an earlier record`);
    }
    byNumber.set(r.number, r.parent);
  });
  return byNumber;
}

function measure(repos, byNumber, w) {
  const groups = Object.fromEntries(GROUPS.map((g) => [g, 0]));
  const seen = new Set();
  let slices = 0;
  let fixRounds = 0;
  let ordinary = 0;
  repos.forEach((repo, i) => {
    for (const [number, at] of repo.merges) {
      if (at < w.start || at >= w.end) continue;
      const parent = byNumber[i].get(number);
      if (parent === undefined) {
        ordinary += 1;
        continue;
      }
      const n = repo.rounds.get(number)?.size ?? 0;
      slices += 1;
      fixRounds += n;
      groups[GROUPS[Math.min(n, 3)]] += 1;
      seen.add(`${i}:${parent}`);
    }
  });
  const missing = repos.filter((repo) => !covers(repo.observed, w)).length;
  return {
    slices: { merges: slices, fixRounds, fixRoundsPerMergedSlice: slices === 0 ? null : round3(fixRounds / slices), parents: seen.size, groups },
    ordinary: { merges: ordinary },
    coverage: { repositories: repos.length, missing, complete: repos.length > 0 && missing === 0 },
  };
}

/** Per window: merged slices with their fix rounds, ordinary merges and coverage. Throws InputError on bad input. */
export function sliceRounds(input) {
  if (!input || typeof input !== "object") throw new InputError("input: expected an object");
  const { windows, repos } = parseInput(input);
  const byNumber = input.repositories.map(parents);
  const result = Object.fromEntries(NAMES.map((n) => [n, measure(repos, byNumber, windows[n])]));
  result.measured = NAMES.some((n) => result[n].slices.merges > 0);
  return result;
}

/** Plain-text report: counts and rates only. */
export function format(result) {
  const lines = NAMES.map((n) => {
    const { slices: s, ordinary, coverage: c } = result[n];
    const rate = s.fixRoundsPerMergedSlice === null ? "unmeasured" : s.fixRoundsPerMergedSlice;
    const groups = GROUPS.map((g) => `${LABELS[g]} ${s.groups[g]}`).join(", ");
    const cover = c.complete ? "complete" : `${c.missing} of ${c.repositories} repositories missing`;
    return `${n}: merged slices ${s.merges} from ${s.parents} parents, fix rounds ${s.fixRounds}, per merged slice ${rate}; ${groups}; ordinary PRs ${ordinary.merges}; coverage ${cover}`;
  });
  if (!result.measured) lines.push("no merged slice in either window; nothing measured");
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
    const result = sliceRounds(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.measured ? 0 : 1;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`slice-rounds: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
