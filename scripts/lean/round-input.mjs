#!/usr/bin/env node
// #3010 slice 2 (for #2481, #2482): turns a saved local list of fix attempts for ONE repository into the "fix-round"
// records compare-windows.mjs reads. Offline: it reads only the one file it is given; no network, no logs, no other files.
//   node scripts/lean/round-input.mjs [--json] <attempts.json>
// Input:
//   { "attempts": [ { "number": 12, "round": "r1", "outcome": "finished", "completed_at": "<ISO UTC>" }, ... ] }
// "attempts" may hold repeated saved lists (lists of lists). "round" is the round id (a string, or an integer as the
// insights fix-round records carry it). Outcomes:
//   completed: "finished" or "completed", with a "completed_at". Only these become records.
//   not completed: "failed", "stopped", "handed-off" or "paused" (an attempt that ran and didn't finish; a later retry of
//     the same round may still complete it), and "started", "launched" or "refused" (a launch, never a completion, even
//     when it carries a time).
// A PR number and round id seen completed several times is one round, at its earliest completed_at: compare-windows.mjs
// counts distinct completed round ids per PR, wherever they ran, so a round finished the day before its PR merged still
// counts for that merge. Rows marked "replayed": true count for nothing, as in compare-windows.mjs.
// Missing evidence is named, never guessed: no "attempts" list, or a row with no number, round or outcome, an outcome
// this script doesn't know, or a completed outcome with no completed_at. Those rows count for nothing, the result is
// marked incomplete and the exit is 1.
// Output (--json): { "records": [ { "kind": "fix-round", "number": 12, "round": "r1", "status": "completed",
//   "at": "<completed_at>" } ], "attempts": { counts }, "missing": [ { "field": "<path>", "reason": "..." } ],
//   "complete": true|false }. "records" is compare-windows.mjs's records list, sorted by number then round: paste it into
// a repository's "records" next to its merged records. Plain text holds counts only.
// Worked example: attempts [ #21 r1 failed, #21 r1 finished 04:00 (a retry), #22 r1 finished 08:00 in two lists,
//   #23 r1 refused ] gives records [ #21 r1 at 04:00, #22 r1 at 08:00 ], 1 duplicate, 1 unfinished, 1 launch.
// Exit 0: complete. Exit 1: printed, but evidence is missing. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: round-input.mjs [--json] <attempts.json>";
// compare-windows.mjs's UTC form, checked here so a refusal names this input's field.
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const COMPLETED = new Set(["finished", "completed"]);
const UNFINISHED = new Set(["failed", "stopped", "handed-off", "paused"]);
const LAUNCHES = new Set(["started", "launched", "refused"]);

export class InputError extends Error {}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The round id as compare-windows.mjs reads it, or null when absent. Throws InputError on a malformed id. */
function roundId(value, where) {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" && value !== "") return value;
  if (Number.isSafeInteger(value) && value >= 0) return String(value);
  throw new InputError(`${where}.round: expected a round id`);
}

/** Fix-round records and counts for a parsed attempts object. Throws InputError on bad input. */
export function roundInput(input) {
  if (!isObject(input)) throw new InputError("input: expected { attempts }");
  const missing = [];
  const rounds = new Map();
  const counts = { saved: 0, completions: 0, unfinished: 0, launches: 0, replayed: 0 };
  if (input.attempts === undefined) {
    missing.push({ field: "attempts", reason: "no saved fix attempt list supplied" });
    return result(rounds, counts, missing);
  }
  if (!Array.isArray(input.attempts)) throw new InputError("attempts: expected a list");
  const rows = input.attempts.flat(Infinity);
  counts.saved = rows.length;
  rows.forEach((row, i) => {
    const where = `attempts[${i}]`;
    if (!isObject(row)) throw new InputError(`${where}: expected a fix attempt object`);
    if (row.number !== undefined && (!Number.isSafeInteger(row.number) || row.number < 1)) throw new InputError(`${where}.number: expected a positive integer`);
    const round = roundId(row.round, where);
    if (row.outcome !== undefined && typeof row.outcome !== "string") throw new InputError(`${where}.outcome: expected a string`);
    if (row.completed_at !== undefined && row.completed_at !== null && (typeof row.completed_at !== "string" || !UTC.test(row.completed_at))) {
      throw new InputError(`${where}.completed_at: expected an ISO UTC time ending in Z`);
    }
    if (row.replayed === true) return void (counts.replayed += 1);
    if (row.number === undefined) return void missing.push({ field: `${where}.number`, reason: "absent: the pull request cannot be identified" });
    if (round === null) return void missing.push({ field: `${where}.round`, reason: "absent: the round cannot be identified" });
    if (row.outcome === undefined) return void missing.push({ field: `${where}.outcome`, reason: "absent: cannot tell a completed round from a launch" });
    if (LAUNCHES.has(row.outcome)) return void (counts.launches += 1);
    if (UNFINISHED.has(row.outcome)) return void (counts.unfinished += 1);
    if (!COMPLETED.has(row.outcome)) return void missing.push({ field: `${where}.outcome`, reason: "not a known outcome: cannot tell whether the round completed" });
    if (typeof row.completed_at !== "string") return void missing.push({ field: `${where}.completed_at`, reason: "absent: a completed round with no completion time" });
    counts.completions += 1;
    const key = `${row.number}\u0000${round}`;
    const earlier = rounds.get(key);
    if (earlier === undefined || Date.parse(row.completed_at) < Date.parse(earlier.at)) rounds.set(key, { number: row.number, round, at: row.completed_at });
  });
  return result(rounds, counts, missing);
}

function result(rounds, counts, missing) {
  const records = [...rounds.values()]
    .sort((a, b) => a.number - b.number || (a.round < b.round ? -1 : a.round > b.round ? 1 : 0))
    .map(({ number, round, at }) => ({ kind: "fix-round", number, round, status: "completed", at }));
  return {
    records,
    attempts: {
      saved: counts.saved,
      rounds: records.length,
      duplicates: counts.completions - records.length,
      unfinished: counts.unfinished,
      launches: counts.launches,
      replayed: counts.replayed,
    },
    missing,
    complete: missing.length === 0,
  };
}

/** Plain-text report: counts and field paths only, never numbers, round ids or times. */
export function format(r) {
  const a = r.attempts;
  const lines = [
    `saved fix attempt rows: ${a.saved}`,
    `  completed rounds: ${a.rounds} (${a.duplicates} repeated completions collapsed to the earliest)`,
    `  left out: ${a.unfinished} unfinished, ${a.launches} launches with no completion, ${a.replayed} replayed`,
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
    const r = roundInput(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(r, null, 2)}\n` : format(r));
    return r.complete ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`round-input: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
