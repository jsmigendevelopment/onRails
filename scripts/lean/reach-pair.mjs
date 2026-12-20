#!/usr/bin/env node
// #3012 slice 2 (for #2481, #2482): compares two saved `session-reach.mjs --json` results, one per day, by kit skill.
// For each skill it shows the share of sessions that used it, sessions reached divided by observed sessions, on each
// day and the change in that share, so the same reach out of a bigger day reads as a drop, not as no change. Change is
// the second day minus the first. A day that observed no sessions is unmeasured, and a skill missing from one day's
// report is missing evidence; neither is ever read as zero. It reads only the two files it is given.
//   node scripts/lean/reach-pair.mjs [--json] [--skill <name>] <first-day.json> <second-day.json>
// Worked example (run from the repo root, with two saved days of session transcripts):
//   node scripts/lean/session-reach.mjs --json <day 1 transcripts> > /tmp/day1.json
//   node scripts/lean/session-reach.mjs --json <day 2 transcripts> > /tmp/day2.json
//   node scripts/lean/reach-pair.mjs --skill build /tmp/day1.json /tmp/day2.json
//   build: 3/4 (75%) -> 3/6 (50%): -25 points, reached 3 -> 3 (0)
// Output holds kit skill names and counts only. "(other)" is not a kit skill, so it is left out of the comparison.
// Exit 0: a report. Exit 2: bad arguments, a missing file, or input that is not session-reach output.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: reach-pair.mjs [--json] [--skill <name>] <first-day.json> <second-day.json>";
/** session-reach.mjs's bucket for names that are not kit skills. */
const OTHER = "(other)";
const SIDES = ["first", "second"];

class InputError extends Error {}

const isCount = (v) => Number.isSafeInteger(v) && v >= 0;

/** One session-reach report as { sessions, skills: Map(skill -> sessions reached) }. Throws InputError. */
function bySkill(report, side) {
  if (!report || typeof report !== "object" || !report.skills || typeof report.skills !== "object") {
    throw new InputError(`${side}: expected session-reach --json output with "sessions" and "skills"`);
  }
  if (!isCount(report.sessions)) throw new InputError(`${side}.sessions: expected a whole number of sessions`);
  const skills = new Map();
  for (const [name, row] of Object.entries(report.skills)) {
    if (name === OTHER) continue;
    if (!isCount(row?.sessions)) throw new InputError(`${side}.skills.${name}.sessions: expected a whole number`);
    // session-reach's definition: a skill counts once per session, so it can't reach more sessions than were observed.
    if (row.sessions > report.sessions) {
      throw new InputError(`${side}.skills.${name}: reached ${row.sessions} of ${report.sessions} sessions`);
    }
    skills.set(name, row.sessions);
  }
  return { sessions: report.sessions, skills };
}

/** Whole percentage points with at most one decimal, exact enough to read and stable to compare. */
const points = (fraction) => Math.round(fraction * 1000) / 10;

/** Compares two parsed session-reach reports by kit skill. `only` limits it to one skill. Throws InputError. */
export function pair(first, second, only) {
  const days = { first: bySkill(first, "first"), second: bySkill(second, "second") };
  const names = only !== undefined ? [only] : [...new Set(SIDES.flatMap((d) => [...days[d].skills.keys()]))].sort();
  const skills = names.map((skill) => {
    const row = { skill };
    const missing = [];
    for (const side of SIDES) {
      const day = days[side];
      const reached = day.skills.get(skill);
      if (day.sessions === 0) missing.push(`the ${side} day observed no sessions`);
      else if (reached === undefined) missing.push(`${skill} is not in the ${side} day's report`);
      row[side] = day.sessions === 0 || reached === undefined
        ? null
        : { reached, of: day.sessions, share: points(reached / day.sessions) };
    }
    if (missing.length) return { ...row, change: null, reading: "missing evidence", missing };
    const change = {
      reached: row.second.reached - row.first.reached,
      // From the exact fractions, not the rounded shares, so rounding never invents or hides a change.
      share: points(row.second.reached / row.second.of - row.first.reached / row.first.of),
    };
    const reading = change.share < 0 ? "smaller share" : change.share > 0 ? "larger share" : "same share";
    return { ...row, change, reading, missing };
  });
  return { sessions: { first: first.sessions, second: second.sessions }, skills };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));
const day = (d) => (d ? `${d.reached}/${d.of} (${d.share}%)` : "unmeasured");

/** One line per skill: each day's reach out of its sessions and share, then the change in points and in reach. */
export function format(result) {
  const lines = [
    `Share of sessions using each skill, first day (${result.sessions.first} sessions) and second day (${result.sessions.second}). Change = second minus first.`,
    "",
  ];
  for (const s of result.skills) {
    const shares = `${day(s.first)} -> ${day(s.second)}`;
    const why = s.missing.length
      ? `missing evidence: ${s.missing.join("; ")}`
      : `${signed(s.change.share)} points, reached ${s.first.reached} -> ${s.second.reached} (${signed(s.change.reached)})`;
    lines.push(`${s.skill}: ${shares}: ${why}`);
  }
  return `${lines.join("\n")}\n`;
}

function parse(argv) {
  const opts = { json: false, skill: undefined, files: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if (argv[i] === "--skill" && argv[i + 1]) opts.skill = argv[++i];
    else if (argv[i].startsWith("-")) return undefined;
    else opts.files.push(argv[i]);
  }
  return opts.files.length === 2 && opts.skill !== OTHER ? opts : undefined;
}

function read(file, side) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) throw new InputError(`${side}: input is not valid JSON`);
    if (error?.code === "ENOENT") throw new InputError(`${side}: input file not found`);
    throw error;
  }
}

function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = pair(read(opts.files[0], "first"), read(opts.files[1], "second"), opts.skill);
    process.stdout.write(opts.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    process.stderr.write(`reach-pair: ${error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
