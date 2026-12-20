#!/usr/bin/env node
// #3099 slice 2 (M1): fix rounds per merged slice. Sibling slice PRs of one issue often run the same round id ("r1"),
// so this counts rounds per PR, never per parent or round id: each merged slice keeps its own distinct completed rounds,
// and a replayed or repeated round record adds nothing. Slice and ordinary PRs are shown apart and reconcile to the
// compare-windows fix-round total. It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/slice-rounds.mjs [--json] <input.json>
// Input: the compare-windows.mjs input. A merged record of a slice PR also carries
//   "parent": <issue number> and "slices": <the parent's slice count>, e.g.
//   { "kind": "merged", "number": 41, "at": "2026-12-01T03:00:00Z", "parent": 3099, "slices": 3 }
//   { "kind": "fix-round", "number": 41, "round": "r1", "status": "completed", "at": "2026-12-01T02:00:00Z" }
// The compare-windows report is printed unchanged first (its defaults untouched), then the per-window split.
// Output holds counts and rates only: no names, titles, paths or identities.
// Exit 0: measured. Exit 1: no merged slice PR in either window, so nothing was measured. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWindows, format, parseInput, InputError } from "./compare-windows.mjs";

const USAGE = "usage: slice-rounds.mjs [--json] <input.json>";
const NAMES = ["before", "after"];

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

const group = (merged, fixRounds) => ({ merged, fixRounds, fixRoundsPerMerged: merged === 0 ? null : round3(fixRounds / merged) });

/** The compare-windows result and, per window, fix rounds on merged slice PRs and on ordinary PRs. */
export function sliceRounds(input) {
  const windows = compareWindows(input);
  const parsed = parseInput(input);
  const infos = input.repositories.map(sliceInfo);
  const split = {};
  for (const n of NAMES) {
    const w = parsed.windows[n];
    const c = { slice: [0, 0], ordinary: [0, 0] };
    const parents = new Set();
    parsed.repos.forEach((repo, i) => {
      for (const [number, at] of repo.merges) {
        if (at < w.start || at >= w.end) continue;
        const info = infos[i].get(number);
        const key = info ? "slice" : "ordinary";
        c[key][0] += 1;
        c[key][1] += repo.rounds.get(number)?.size ?? 0;
        if (info) parents.add(`${i}:${info.parent}`);
      }
    });
    split[n] = {
      slices: { ...group(...c.slice), parents: parents.size },
      ordinary: group(...c.ordinary),
      reconciles: c.slice[1] + c.ordinary[1] === windows[n].fixRounds && c.slice[0] + c.ordinary[0] === windows[n].merges,
    };
  }
  return { windows, split, measured: NAMES.some((n) => split[n].slices.merged > 0) };
}

const rate = (n) => (n === null ? "undefined (none merged)" : String(n));

/** Plain-text report: the compare-windows report unchanged, then fix rounds per merged slice and per ordinary PR. */
export function formatSliceRounds(result) {
  const lines = [format(result.windows).trimEnd()];
  lines.push("fix rounds by PR kind:");
  for (const n of NAMES) {
    const { slices: s, ordinary: o, reconciles } = result.split[n];
    lines.push(`  ${n}: merged slices ${s.merged} from ${s.parents} parents, fix rounds ${s.fixRounds}, per merged slice ${rate(s.fixRoundsPerMerged)}; ordinary PRs ${o.merged}, fix rounds ${o.fixRounds}, per PR ${rate(o.fixRoundsPerMerged)}${reconciles ? "" : " (does not reconcile)"}`);
  }
  if (!result.measured) lines.push("nothing measured: no merged slice PR in either window");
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
    const result = sliceRounds(input);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatSliceRounds(result));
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
