#!/usr/bin/env node
// #3010 slice 3 (for #2481, #2482): joins two separately saved record lists for ONE observed repository, the merged
// records and the fix-round records in compare-windows.mjs's format, into the one repository entry compare-windows.mjs
// reads. Offline: it reads only the one file it is given; no network, no logs, no other files.
//   node scripts/lean/repository-input.mjs [--json] <input.json>
// Input:
//   { "repository": "<repo key>",                                  the entry's "name"
//     "observed": { "start": "<ISO UTC>", "end": "<ISO UTC>" },    the span the records were watched over
//     "merged":    [ { "kind": "merged", "number": 12, "at": "..." } ],                                  e.g. merge-input.mjs
//     "fixRounds": [ { "kind": "fix-round", "number": 12, "round": "<id>", "status": "completed", "at": "..." } ] } e.g. round-input.mjs
// Each list may also be a saved output object holding a "records" list. The observed span is kept exactly as supplied,
// never narrowed to the first and last event: a quiet day watched end to end is a full observation, and a day watched
// for a few hours is not, whatever the event count. Every record is kept as supplied; compare-windows.mjs still applies
// its own rules (earliest merge, distinct completed rounds, replayed and refused records count for nothing).
// Missing evidence is named, never guessed: no repository key, no observed span, or either list absent. An empty list
// is a saved observation of no events; an absent one is not. Then no entry is emitted, the exit is 1.
// Output (--json): { "repository": { "name", "observed", "records" } | null, "counts": { ... },
//   "missing": [ { "field": "<path>", "reason": "..." } ], "complete": true|false }. "repository" is one entry for
//   compare-windows.mjs's "repositories" list. Plain text holds counts only.
// Worked example: repository "r", observed 2026-12-01T00:00Z to 2026-12-03T00:00Z, merged [ #7 at 2026-12-01T10:00Z ],
//   fixRounds [ #7 round a completed at 09:00Z ] gives { name: "r", observed: <as supplied>, records: [ merged #7,
//   fix-round #7 a ] }: 1 merged record, 1 fix-round record, observed 48 hours.
// Exit 0: complete. Exit 1: printed, but evidence is missing. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: repository-input.mjs [--json] <input.json>";
// compare-windows.mjs's UTC form, checked here so a refusal names this input's field.
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const LISTS = [
  { field: "merged", kind: "merged", what: "merged records" },
  { field: "fixRounds", kind: "fix-round", what: "fix-round records" },
];

export class InputError extends Error {}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function instant(value, where) {
  if (typeof value !== "string" || !UTC.test(value) || Number.isNaN(Date.parse(value))) {
    throw new InputError(`${where}: expected an ISO UTC time ending in Z`);
  }
  return Date.parse(value);
}

/** compare-windows.mjs's record rules, checked per list so a record in the wrong list is refused, not silently moved. */
function record(r, kind, where) {
  if (!isObject(r)) throw new InputError(`${where}: expected an object`);
  if (r.kind !== kind) throw new InputError(`${where}.kind: expected ${kind} in this list`);
  if (!Number.isInteger(r.number) || r.number < 1) throw new InputError(`${where}.number: expected a positive integer`);
  instant(r.at, `${where}.at`);
  if (kind === "fix-round" && (typeof r.round !== "string" || r.round === "")) throw new InputError(`${where}.round: expected an id`);
  return r;
}

/** The records of one supplied list: a bare list, or a saved output object's "records". null when absent. */
function list(value, { field, kind }) {
  if (value === undefined || value === null) return null;
  const rows = isObject(value) ? value.records : value;
  const where = isObject(value) ? `${field}.records` : field;
  if (!Array.isArray(rows)) throw new InputError(`${where}: expected a list of records`);
  return rows.map((r, i) => record(r, kind, `${where}[${i}]`));
}

/** The one repository entry for a parsed input object. Throws InputError on bad input. */
export function repositoryInput(input) {
  if (!isObject(input)) throw new InputError("input: expected { repository, observed, merged, fixRounds }");
  const missing = [];
  let name = null;
  if (input.repository === undefined) missing.push({ field: "repository", reason: "absent: the repository key was not supplied" });
  else if (typeof input.repository !== "string" || input.repository.trim() === "") throw new InputError("repository: expected a non-empty key");
  else name = input.repository;
  let observed = null;
  let hours = null;
  if (input.observed === undefined) missing.push({ field: "observed", reason: "absent: the observation span was not supplied" });
  else {
    if (!isObject(input.observed)) throw new InputError("observed: expected { start, end }");
    const start = instant(input.observed.start, "observed.start");
    const end = instant(input.observed.end, "observed.end");
    if (end <= start) throw new InputError("observed.end: must be after observed.start");
    observed = { start: input.observed.start, end: input.observed.end };
    hours = Math.round(((end - start) / 3600000) * 1000) / 1000;
  }
  const lists = LISTS.map((l) => {
    const rows = list(input[l.field], l);
    if (rows === null) missing.push({ field: l.field, reason: `absent: no saved ${l.what} supplied` });
    return rows;
  });
  const [merged, fixRounds] = lists;
  const complete = missing.length === 0;
  return {
    repository: complete ? { name, observed, records: [...merged, ...fixRounds] } : null,
    counts: {
      mergedRecords: merged?.length ?? null,
      mergedPrs: merged ? new Set(merged.map((r) => r.number)).size : null,
      fixRoundRecords: fixRounds?.length ?? null,
      observedHours: hours,
    },
    missing,
    complete,
  };
}

const count = (n) => (n === null ? "missing" : String(n));

/** Plain-text report: counts and field paths only, never names, numbers or times. */
export function format(r) {
  const c = r.counts;
  const lines = [
    `merged records: ${count(c.mergedRecords)} (${count(c.mergedPrs)} pull requests)`,
    `fix-round records: ${count(c.fixRoundRecords)}`,
    `observed: ${c.observedHours === null ? "missing" : `${c.observedHours} hours, as supplied`}`,
  ];
  if (r.complete) lines.push("evidence: complete (one repository entry)");
  else {
    lines.push(`evidence: MISSING for ${r.missing.length} input(s); no repository entry is emitted`);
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
    const r = repositoryInput(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(r, null, 2)}\n` : format(r));
    return r.complete ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`repository-input: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
