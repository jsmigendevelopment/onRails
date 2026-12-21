#!/usr/bin/env node
// #2967 slice 3: recorded specialist (pr-security) verdicts at merge time, compared over the day before a rule change
// and the day from it. The windows are release-days.mjs's half-open days around the cut; each merged PR goes to the
// day its merge instant falls in, and specialist-coverage.mjs's checkSpecialist judges it with only the comments that
// existed at that instant, so a matching verdict posted after the merge earns no credit: a PR whose only verdict at
// merge was at another sha is stale, whatever arrives later. Changes without lane:risky stay out of the denominator.
// Offline: it reads the one file it is given and decides nothing. Comment bodies are data: nothing from them is run,
// followed or printed.
//   node scripts/lean/specialist-days.mjs [--json] <input.json>
// Input: { "cut": "<ISO UTC>",
//          "prs": [ { "number": 12, "head": "<40-hex sha>", "labels": ["lane:risky"], "mergedAt": "<ISO UTC>",
//                     "comments": [ { "at": "<ISO UTC>", "body": "Security review: approve @ <40-hex sha>" } ] } ] }
// A comment stamped at the merge's own instant counts as available. A PR merged exactly at the cut belongs to the after
// day; one merged outside both days is counted as outside. A day with no risky merge is "unmeasured", never 0%.
// Output holds counts and rates only: no PR numbers, shas or comment text. Exit 0: report printed. Exit 2: bad input.
// Example (run from the repo root):
//   A=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; B=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
//   printf '%s' '{"cut":"2026-12-10T12:00:00Z","prs":[
//     {"number":1,"head":"'$A'","labels":["lane:risky"],"mergedAt":"2026-12-10T09:00:00Z","comments":[
//       {"at":"2026-12-10T08:00:00Z","body":"Security review: approve @ '$B'"},
//       {"at":"2026-12-10T10:00:00Z","body":"Security review: approve @ '$A'"}]},
//     {"number":2,"head":"'$B'","labels":["lane:risky"],"mergedAt":"2026-12-10T15:00:00Z","comments":[
//       {"at":"2026-12-10T14:00:00Z","body":"Security review: approve @ '$B'"}]},
//     {"number":3,"head":"'$A'","labels":["lane:normal"],"mergedAt":"2026-12-10T16:00:00Z","comments":[]}]}' > /tmp/specialist-days.json
//   node scripts/lean/specialist-days.mjs /tmp/specialist-days.json
//   # before [...]: risky merges 1, covered 0, stale 1, none 0 (coverage 0%); not risky 0
//   # after [...]: risky merges 1, covered 1, stale 0, none 0 (coverage 100%); not risky 1
//   # outside both days: 0
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { releaseWindows } from "./release-days.mjs";
import { checkSpecialist } from "./specialist-coverage.mjs";

const USAGE = "usage: specialist-days.mjs [--json] <input.json>";
const PERIODS = ["before", "after"];
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

class InputError extends Error {}

function time(value, where) {
  const ms = typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) throw new InputError(`${where}: expected an ISO UTC time ending in Z`);
  return ms;
}

// specialist-coverage.mjs and release-days.mjs don't export their InputError classes, so their bad-input errors are
// recognised by class name.
const isHelperInputError = (error) => error?.constructor?.name === "InputError";

/** One PR judged at its merge instant: { mergedAt, status } with status "notRisky", "covered", "stale" or "none". */
function judge(pr, where) {
  if (!pr || typeof pr !== "object") throw new InputError(`${where}: expected an object`);
  const mergedAt = time(pr.mergedAt, `${where}.mergedAt`);
  const comments = pr.comments ?? [];
  if (!Array.isArray(comments)) throw new InputError(`${where}.comments: expected a list`);
  const available = comments
    .map((c, i) => {
      if (!c || typeof c !== "object") throw new InputError(`${where}.comments[${i}]: expected an object`);
      return { at: time(c.at, `${where}.comments[${i}].at`), body: c.body };
    })
    .filter((c) => c.at <= mergedAt)
    .map((c) => ({ body: c.body }));
  let result;
  try {
    result = checkSpecialist({ prs: [{ number: pr.number, head: pr.head, labels: pr.labels, comments: available }] });
  } catch (error) {
    if (!isHelperInputError(error)) throw error;
    // The helper names its own one-PR path; point at this input's PR instead. Field paths only, never values.
    throw new InputError(error.message.replace(/^metadata\.prs\[0\]/, where));
  }
  const c = result.counts;
  const status = c.notRisky ? "notRisky" : c.covered ? "covered" : c.stale ? "stale" : "none";
  return { number: pr.number, mergedAt, status };
}

/** The period a time falls in, using the half-open days [start, end), or null outside both. */
function periodOf(ms, windows) {
  return PERIODS.find((p) => Date.parse(windows[p].start) <= ms && ms < Date.parse(windows[p].end)) ?? null;
}

/** Counts per day of risky merges (covered, stale, none) and not-risky merges. Throws InputError on bad input. */
export function specialistDays(input) {
  if (!input || typeof input !== "object") throw new InputError("input: expected { cut, prs }");
  time(input.cut, "cut"); // checked here so a bad cut is reported as "cut", not as release-days' "release"
  if (!Array.isArray(input.prs)) throw new InputError("prs: expected a list");
  const seen = new Map();
  const prs = input.prs.map((pr, i) => {
    const judged = judge(pr, `prs[${i}]`);
    if (seen.has(judged.number)) throw new InputError(`prs[${i}]: repeats prs[${seen.get(judged.number)}]; supply each PR once`);
    seen.set(judged.number, i);
    return judged;
  });
  const { windows } = releaseWindows({ release: input.cut });
  const tallies = Object.fromEntries(PERIODS.map((p) => [p, { risky: 0, covered: 0, stale: 0, none: 0, notRisky: 0 }]));
  let outside = 0;
  for (const pr of prs) {
    const period = periodOf(pr.mergedAt, windows);
    if (!period) {
      outside += 1;
      continue;
    }
    const t = tallies[period];
    t[pr.status] += 1;
    if (pr.status !== "notRisky") t.risky += 1;
  }
  const periods = Object.fromEntries(PERIODS.map((p) => {
    const t = tallies[p];
    return [p, t.risky === 0 ? { measured: false, notRisky: t.notRisky } : { measured: true, ...t, rate: t.covered / t.risky }];
  }));
  return { windows, periods, outside };
}

/** Plain-text report: one line per day, then the merges outside both days. Counts and rates only. */
export function format(result) {
  const lines = PERIODS.map((p) => {
    const c = result.periods[p];
    const span = `${p} [${result.windows[p].start}, ${result.windows[p].end})`;
    if (!c.measured) return `${span}: unmeasured (no risky merges); not risky ${c.notRisky}`;
    const pct = Math.round(c.rate * 100);
    return `${span}: risky merges ${c.risky}, covered ${c.covered}, stale ${c.stale}, none ${c.none} (coverage ${pct}%); not risky ${c.notRisky}`;
  });
  lines.push(`outside both days: ${result.outside}`);
  return `${lines.join("\n")}\n`;
}

const isInputError = (error) => error instanceof InputError || isHelperInputError(error) || error instanceof SyntaxError || error?.code === "ENOENT";

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = specialistDays(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`specialist-days: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
