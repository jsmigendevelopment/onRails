#!/usr/bin/env node
// #3010 slice 1 (for #2481, #2482): turns saved REST pull request exports for ONE repository into the "merged" records
// compare-windows.mjs reads. Offline: it reads only the one file it is given; no network, no logs, no other files.
//   node scripts/lean/merge-input.mjs [--json] <export.json>
// Save the export with `gh api 'repos/O/R/pulls?state=all&per_page=100&page=N'` (one call per page) and put the pages
// in one file. Input:
//   { "repository": "owner/name",                     (optional; every pull's base.repo.full_name must match it)
//     "pulls": [ <REST pull: number, state, merged_at, base.repo.full_name>, ... ] }
// "pulls" may hold pages or repeated exports (lists of lists). A pull with a merged_at is merged; one without is left
// out, as open (state "open") or closed without merge (state "closed"). A number seen in several exports is one pull
// request: merged if any export saw it merged, at its earliest merged_at (compare-windows.mjs's earliest-merge rule).
// Missing evidence is named, never guessed: no "pulls" list, or a pull with no number, or with neither a merged_at
// field nor a state that settles it. Those rows count for nothing, the result is marked incomplete and the exit is 1.
// Output (--json): { "records": [ { "kind": "merged", "number": 12, "at": "<merged_at>" } ], "pulls": { counts },
//   "missing": [ { "field": "<path>", "reason": "..." } ], "complete": true|false }. "records" is compare-windows.mjs's
// records list, sorted by number: paste it into a repository's "records". Plain text holds counts only.
// Worked example: pulls [ #7 merged 10:00 in export 1, #7 merged 10:00 in export 2, #8 closed, #9 open ] gives
//   records [ { kind: "merged", number: 7, at: "2026-12-01T10:00:00Z" } ], 1 merged, 1 duplicate, 1 open, 1 closed.
// Exit 0: complete. Exit 1: printed, but evidence is missing. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: merge-input.mjs [--json] <export.json>";
// compare-windows.mjs's UTC form, checked here so a refusal names this input's field.
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

export class InputError extends Error {}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const slug = (value) => (typeof value === "string" && /^[^/\s]+\/[^/\s]+$/.test(value) ? value.toLowerCase() : null);

/** The one repository the export is for: the supplied key, else the first pull's; a second repository is refused. */
function repositoryCheck(supplied) {
  let key = null;
  if (supplied !== undefined) {
    key = slug(supplied);
    if (!key) throw new InputError("repository: expected owner/name");
  }
  return (pull, where) => {
    const name = pull.base?.repo?.full_name;
    if (name === undefined) return;
    const own = slug(name);
    if (!own) throw new InputError(`${where}.base.repo.full_name: expected owner/name`);
    if (key === null) key = own;
    else if (own !== key) throw new InputError(`${where}.base.repo.full_name: another repository; supply one repository per export`);
  };
}

/** Merge records and counts for a parsed export object. Throws InputError on bad input. */
export function mergeInput(input) {
  if (!isObject(input)) throw new InputError("input: expected { repository, pulls }");
  const missing = [];
  if (input.pulls === undefined) {
    missing.push({ field: "pulls", reason: "no saved pull request export supplied" });
    return result(new Map(), new Set(), new Set(), 0, 0, missing);
  }
  if (!Array.isArray(input.pulls)) throw new InputError("pulls: expected a list");
  const sameRepository = repositoryCheck(input.repository);
  const rows = input.pulls.flat(Infinity);
  const merges = new Map();
  const open = new Set();
  const closed = new Set();
  let observed = 0;
  rows.forEach((pull, i) => {
    const where = `pulls[${i}]`;
    if (!isObject(pull)) throw new InputError(`${where}: expected a pull request object`);
    sameRepository(pull, where);
    if (pull.number === undefined) return void missing.push({ field: `${where}.number`, reason: "absent: the pull request cannot be identified" });
    if (!Number.isSafeInteger(pull.number) || pull.number < 1) throw new InputError(`${where}.number: expected a positive integer`);
    if (pull.merged_at !== undefined && pull.merged_at !== null) {
      if (typeof pull.merged_at !== "string" || !UTC.test(pull.merged_at)) throw new InputError(`${where}.merged_at: expected an ISO UTC time ending in Z`);
      observed += 1;
      const earlier = merges.get(pull.number);
      if (earlier === undefined || Date.parse(pull.merged_at) < Date.parse(earlier)) merges.set(pull.number, pull.merged_at);
      return;
    }
    // No merge time: only an explicit state settles it. "closed" with merged_at absent (not null) could be a merge.
    if (pull.state === "open") return void open.add(pull.number);
    if (pull.state === "closed" && pull.merged_at === null) return void closed.add(pull.number);
    if (pull.state !== undefined && pull.state !== "open" && pull.state !== "closed") throw new InputError(`${where}.state: expected open or closed`);
    missing.push({ field: `${where}.merged_at`, reason: "absent: cannot tell a merge from an unmerged pull request" });
  });
  return result(merges, open, closed, rows.length, observed, missing);
}

function result(merges, open, closed, saved, observed, missing) {
  const numbers = [...merges.keys()].sort((a, b) => a - b);
  // A number merged in any export is merged; earlier exports that saw it open or closed don't count it twice.
  const notMerged = (set) => [...set].filter((n) => !merges.has(n)).length;
  return {
    records: numbers.map((number) => ({ kind: "merged", number, at: merges.get(number) })),
    pulls: {
      saved,
      merged: numbers.length,
      duplicates: observed - numbers.length,
      open: notMerged(new Set([...open].filter((n) => !closed.has(n)))),
      closedUnmerged: notMerged(closed),
    },
    missing,
    complete: missing.length === 0,
  };
}

/** Plain-text report: counts and field paths only, never numbers, names or times. */
export function format(r) {
  const p = r.pulls;
  const lines = [
    `saved pull request rows: ${p.saved}`,
    `  merged: ${p.merged} (${p.duplicates} repeated observations collapsed to the earliest merge)`,
    `  left out: ${p.open} open, ${p.closedUnmerged} closed without merge`,
  ];
  if (r.complete) lines.push("evidence: complete");
  else {
    lines.push(`evidence: MISSING for ${r.missing.length} observation(s); these count for nothing, and the records are not a full measurement`);
    for (const m of r.missing) lines.push(`  missing ${m.field}: ${m.reason}`);
  }
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const r = mergeInput(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(r, null, 2)}\n` : format(r));
    return r.complete ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`merge-input: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
