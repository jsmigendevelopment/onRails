#!/usr/bin/env node
// #3092 slice 5 (M1): of the supplied changes that touch a decision file, how many cite every changed decision (fully
// cited), only some of them (partial) or none (uncited). It reads only the one file it is given: no network, no logs,
// no other files, and it decides nothing: no gate, label or merge rule follows from it.
//   node scripts/lean/observed-decisions.mjs [--json] <input.json>
// Input: { "changes": [ { "changed": ["docs/decisions/3092-1.md", "src/a.ts"], "body": "... decision 3092-1 ..." } ] }
// Each change is counted by decision-citations.mjs's countCitations on its own, read-only, so a file matches by the same
// rule: its body cites that exact id (`decision <id>` or `docs/decisions/<id>.md`). A change that changes no decision
// file is skipped, as there. The underlying per-file counts are countCitations over every change with a changed list,
// unaltered: matching and missing are the observed files, unknown files are not observed.
// Missing evidence never passes: a change without a "changed" list, or whose body the record doesn't hold (null or
// absent), is unknown. Unknown changes stay out of the measured denominator.
// Output holds counts and change positions only: no ids, paths or body text. Exit 0: report printed. Exit 2: bad input.
// Example (run from the repo root; exit 0, prints "changes 1, skipped 0, unknown 1, measured 0, fully cited 0 of 0" and
// "files: 0 matching of 0 observed, 0 missing, 1 unknown"):
//   echo '{"changes":[{"changed":["docs/decisions/1-1.md"],"body":null}]}' > /tmp/decisions.json
//   node scripts/lean/observed-decisions.mjs /tmp/decisions.json
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { changedIds, countCitations } from "./decision-citations.mjs";

const USAGE = "usage: observed-decisions.mjs [--json] <input.json>";
const STATUSES = ["full", "partial", "uncited", "unknown", "skipped"];

class InputError extends Error {}

const absent = (v) => v === undefined || v === null;

/** One change checked, keeping only the fields countCitations reads. Throws on a wrong type, never on absence. */
function readChange(change, where) {
  if (!change || typeof change !== "object" || Array.isArray(change)) throw new InputError(`${where}: expected an object`);
  if (!absent(change.changed) && (!Array.isArray(change.changed) || change.changed.some((p) => typeof p !== "string"))) {
    throw new InputError(`${where}.changed: expected an array of paths`);
  }
  if (!absent(change.body) && typeof change.body !== "string") throw new InputError(`${where}.body: expected a string or null`);
  return { changed: absent(change.changed) ? null : change.changed, body: absent(change.body) ? null : change.body };
}

/** The status of one change, from countCitations run on that change alone. */
function statusOf(change) {
  if (change.changed === null) return "unknown";
  if (!changedIds(change.changed).length) return "skipped";
  const c = countCitations({ records: [change] });
  if (c.unknown) return "unknown";
  if (!c.missing) return "full";
  return c.matching ? "partial" : "uncited";
}

/** The report for a parsed input object. Throws InputError on bad input. */
export function observeDecisions(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.changes)) throw new InputError('input: expected { "changes": [] }');
  const changes = input.changes.map((c, i) => readChange(c, `input.changes[${i}]`));
  const counts = { changes: changes.length, measured: 0, ...Object.fromEntries(STATUSES.map((s) => [s, 0])) };
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, []]));
  changes.forEach((change, i) => {
    const status = statusOf(change);
    counts[status] += 1;
    byStatus[status].push(i);
  });
  counts.measured = counts.full + counts.partial + counts.uncited;
  const all = countCitations({ records: changes.filter((c) => c.changed !== null) });
  const files = { matching: all.matching, missing: all.missing, unknown: all.unknown, observed: all.matching + all.missing };
  return { counts, changes: byStatus, files };
}

/** Plain-text report: counts and change positions only. */
export function format(result) {
  const c = result.counts;
  const f = result.files;
  const lines = [`changes ${c.changes}, skipped ${c.skipped}, unknown ${c.unknown}, measured ${c.measured}, fully cited ${c.full} of ${c.measured}`];
  if (c.measured) lines.push(`partial ${c.partial}, uncited ${c.uncited}`);
  lines.push(`files: ${f.matching} matching of ${f.observed} observed, ${f.missing} missing, ${f.unknown} unknown`);
  if (c.unknown) lines.push(`unknown (missing evidence): changes[${result.changes.unknown.join(", ")}]`);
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
    const result = observeDecisions(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`observed-decisions: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
