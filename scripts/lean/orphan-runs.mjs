#!/usr/bin/env node
// #3011 slice 3 (for #2481, #2482): leftover processes on the two observed days around a release. It feeds
// orphan-counts.mjs, unchanged, the release-days.mjs UTC windows [release - 24h, release) and
// [release, release + 24h) with the supplied saved snapshots and task completions, so each day's counts equal
// `orphan-counts.mjs --json` over the same input with those windows. A snapshot taken exactly at the release is in
// the after day.
// Tasks are also shown by kind, on the day their task ended: leftover (a snapshot taken at or after the end, on that
// day, shows a live record of the task, as orphan-counts counts it), clean (snapshots after the end show none),
// unobserved (no snapshot on that day at or after the end). An unobserved task never counts as clean. A task still
// running is "running"; one that ended on neither day is "outside".
// A day with no snapshot is unmeasured, and it and every unobserved task are listed as missing evidence; the
// comparison is then "incomplete": an absent observation never counts as a pass. It reads only its input file: it
// never lists, inspects or signals a live process.
//   node scripts/lean/orphan-runs.mjs [--json] <input.json>
// Input: { "release": "<ISO UTC>", "snapshots": [ ... ], "tasks": [ ... ] }, snapshots and tasks as orphan-counts.mjs
// reads them. Output holds counts only: no pids, sessions, commands or paths; a task is named by its position in
// "tasks". Exit 2: bad input.
//
// Worked example. snapshots.json:
//   { "release": "2026-12-18T12:00:00Z",
//     "tasks": [ { "session": "a", "endedAt": "2026-12-17T20:00:00Z" },   // its server keeps running -> leftover
//                { "session": "b", "endedAt": "2026-12-17T21:00:00Z" } ], // its server has stopped   -> clean
//     "snapshots": [
//       { "at": "2026-12-17T22:00:00Z", "procs": [ <a's record, pid 201>, <b's record, pid 202> ], "live": [ { "pid": 201, "start": "s-201" } ] },
//       { "at": "2026-12-18T02:00:00Z", "procs": [ <a's record, pid 201> ], "live": [ { "pid": 201, "start": "s-201" } ] },
//       { "at": "2026-12-18T12:00:00Z", "procs": [], "live": [] } ] }   // exactly at the release: a measured zero after
//   $ node scripts/lean/orphan-runs.mjs snapshots.json
//   Leftover processes around the release 2026-12-18T12:00:00.000Z (counts only).
//   before [2026-12-17T12:00:00.000Z, 2026-12-18T12:00:00.000Z): 2 snapshots, 1 live (1 orphans, 0 owned, 0 unmatched); tasks ended 2 (1 leftover, 1 clean, 0 unobserved)
//   after [2026-12-18T12:00:00.000Z, 2026-12-19T12:00:00.000Z): 1 snapshots, 0 live (0 orphans, 0 owned, 0 unmatched); tasks ended 0 (0 leftover, 0 clean, 0 unobserved)
//   tasks running: 0; ended outside both days: 0
//   comparison: complete
// Drop the last snapshot and the after day reads "unmeasured", with "missing evidence: after: no snapshot ..." and
// "comparison: incomplete". The same counts: orphan-counts.mjs --json on { windows, snapshots, tasks }.
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { InputError as CountError, orphanCounts } from "./orphan-counts.mjs";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: orphan-runs.mjs [--json] <input.json>";
const DAYS = ["before", "after"];
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

export class InputError extends Error {}

function counted(input) {
  try { return orphanCounts(input); } catch (e) { throw e instanceof CountError ? new InputError(e.message) : e; }
}

/** "leftover", "clean" or "unobserved" for one ended task, from the snapshots on its day at or after its end. */
function taskKind(task, endedAt, day, input) {
  const { only } = counted({
    windows: { only: { start: endedAt, end: day.end } },
    snapshots: input.snapshots,
    tasks: [task],
  });
  if (!only.measured) return "unobserved";
  return only.orphans > 0 ? "leftover" : "clean";
}

/** The comparison for one input: orphan-counts' per-day counts, tasks by kind, and the missing evidence. */
export function orphanRuns(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new InputError("input: expected { release, snapshots, tasks }");
  if (input.release === undefined) throw new InputError("release: missing; it sets both days");
  if (input.windows !== undefined) throw new InputError("windows: not accepted; the release sets both days");
  let windows;
  try { ({ windows } = releaseWindows({ release: input.release })); } catch (e) { throw new InputError(e.message); }
  const counts = counted({ windows, snapshots: input.snapshots, tasks: input.tasks });
  const days = Object.fromEntries(DAYS.map((d) => [d, {
    ...windows[d], counts: counts[d], tasks: { ended: 0, leftover: 0, clean: 0, unobserved: 0 },
  }]));
  const missing = [];
  let running = 0, outside = 0;
  input.tasks.forEach((task, i) => {
    if (task.endedAt === null || task.endedAt === undefined) { running += 1; return; }
    const end = typeof task.endedAt === "string" && UTC.test(task.endedAt) ? Date.parse(task.endedAt) : NaN;
    const name = DAYS.find((d) => end >= Date.parse(windows[d].start) && end < Date.parse(windows[d].end));
    if (!name) { outside += 1; return; }
    const day = days[name];
    const kind = taskKind(task, task.endedAt, windows[name], input);
    day.tasks.ended += 1;
    day.tasks[kind] += 1;
    if (kind === "unobserved") missing.push(`task ${i + 1}: no snapshot on the ${name} day at or after its end, so its leftovers are unmeasured`);
  });
  for (const d of DAYS) {
    if (!days[d].counts.measured) missing.unshift(`${d}: no snapshot in this day, so its leftovers are unmeasured`);
  }
  return {
    release: new Date(Date.parse(windows.after.start)).toISOString(),
    before: days.before,
    after: days.after,
    running,
    outside,
    missing,
    comparison: missing.length ? "incomplete" : "complete",
  };
}

/** Plain-text report, counts only. */
export function format(result) {
  const lines = [`Leftover processes around the release ${result.release} (counts only).`];
  for (const name of DAYS) {
    const d = result[name], c = d.counts, t = d.tasks;
    const seen = c.measured
      ? `${c.snapshots} snapshots, ${c.live} live (${c.orphans} orphans, ${c.owned} owned, ${c.unmatched} unmatched)`
      : "unmeasured";
    lines.push(`${name} [${d.start}, ${d.end}): ${seen}; tasks ended ${t.ended} (${t.leftover} leftover, ${t.clean} clean, ${t.unobserved} unobserved)`);
  }
  lines.push(`tasks running: ${result.running}; ended outside both days: ${result.outside}`);
  for (const m of result.missing) lines.push(`missing evidence: ${m}`);
  lines.push(`comparison: ${result.comparison}`);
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
    let input;
    try { input = JSON.parse(readFileSync(files[0], "utf8")); } catch (e) {
      throw new InputError(e?.code === "ENOENT" ? "input file not found" : "input is not valid JSON");
    }
    const result = orphanRuns(input);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    // The reason names a field, never the input's values.
    process.stderr.write(`orphan-runs: ${error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
