#!/usr/bin/env node
// #2566: measures AGENTS.md rule 15 ("when a task is done, stop what you started for it") from saved, read-only
// process registry snapshots and task completion records. It reads only its input file: it never lists or signals a
// process and never touches a registry.
//   node scripts/lean/orphan-counts.mjs [--json | --cells] <input.json>
// --cells (#3974 slice 4) prints the "Clean up what you start" row's Before and After cells for docs/lean-core.md's
// Compliance table, in table order, from the same counts: distinct orphan processes out of distinct live ones, with the
// snapshots read. A window with no snapshot, or one the input doesn't define, says which observation is missing instead
// of a zero. Owned and unmatched processes never count as orphans; unmatched ones sit on their own line.
// Input:
//   { "windows": { "before": { "start": "<ISO UTC>", "end": "<ISO UTC>" }, "after": { ... } },   (optional)
//     "snapshots": [ { "at": "<ISO UTC>", "procs": [ <registry records, as procs.mjs writes them> ],
//                      "live": [ { "pid": 123, "start": "<process start, as procs-sys reads it>" } ] } ],
//     "tasks": [ { "session": "<session id>", "endedAt": "<ISO UTC>" | null } ] }
// Liveness and ownership are the registry's own (procs-records.mjs inspect): a record is live only when a process with
// its pid and recorded start time was running, and it belongs to the task with its session id. An orphan is a live
// record whose task had ended by the snapshot. A live record of a running task is still owned, and one with no task
// record is unmatched: neither counts as an orphan, so a blind live-process count can't inflate the result.
// A record counts once per window, however many snapshots show it. A window with no snapshot is unmeasured.
// Output holds counts only: no ids, commands, paths or sessions. Exit 2: bad arguments or input.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspect } from "../../.agents/skills/ask/scripts/procs-records.mjs";

const USAGE = "usage: orphan-counts.mjs [--json | --cells] <input.json>";
const ITEM = "Clean up what you start";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const NOBODY = { session: null, agent: null };

export class InputError extends Error {}

function instant(value, where) {
  const ms = typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) throw new InputError(`${where}: expected an ISO UTC time ending in Z`);
  return ms;
}

function windowsOf(input) {
  if (input.windows === undefined) return { all: { start: -Infinity, end: Infinity } };
  if (!input.windows || typeof input.windows !== "object") throw new InputError("windows: expected an object");
  return Object.fromEntries(Object.entries(input.windows).map(([name, w]) => {
    const start = instant(w?.start, `windows.${name}.start`), end = instant(w?.end, `windows.${name}.end`);
    if (end <= start) throw new InputError(`windows.${name}: end must be after start`);
    return [name, { start, end }];
  }));
}

/** Session id → when its task ended (Infinity while it still runs). A session listed twice is refused. */
function taskEnds(tasks) {
  if (!Array.isArray(tasks)) throw new InputError("tasks: expected an array");
  const ends = new Map();
  tasks.forEach((t, i) => {
    if (typeof t?.session !== "string" || t.session === "") throw new InputError(`tasks[${i}].session: expected an id`);
    if (ends.has(t.session)) throw new InputError(`tasks[${i}].session: listed twice`);
    ends.set(t.session, t.endedAt === null || t.endedAt === undefined ? Infinity : instant(t.endedAt, `tasks[${i}].endedAt`));
  });
  return ends;
}

function snapshot(s, i) {
  const where = `snapshots[${i}]`;
  if (!s || typeof s !== "object" || !Array.isArray(s.procs) || !Array.isArray(s.live)) {
    throw new InputError(`${where}: expected { at, procs: [], live: [] }`);
  }
  const live = new Map(s.live.map((p, j) => {
    if (!Number.isInteger(p?.pid)) throw new InputError(`${where}.live[${j}].pid: expected an integer`);
    return [p.pid, { start: p.start }];
  }));
  const at = instant(s.at, `${where}.at`);
  return { at, seen: inspect(s.procs.filter((r) => r && typeof r === "object"), live, NOBODY, at) };
}

const keyOf = (r) => JSON.stringify([r.id ?? null, r.pid, r.start]);

/** Per window: snapshots, and distinct live records split into orphans, owned and unmatched; or unmeasured. */
export function orphanCounts(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.snapshots)) throw new InputError("expected { snapshots: [], tasks: [] }");
  const windows = windowsOf(input), ends = taskEnds(input.tasks), snaps = input.snapshots.map(snapshot);
  return Object.fromEntries(Object.entries(windows).map(([name, w]) => {
    const inside = snaps.filter((s) => s.at >= w.start && s.at < w.end);
    if (!inside.length) return [name, { measured: false }];
    const kinds = { orphans: new Set(), owned: new Set(), unmatched: new Set() };
    for (const { at, seen } of inside) {
      for (const r of seen.filter((x) => x.alive)) {
        const end = typeof r.session === "string" ? ends.get(r.session) : undefined;
        const kind = end === undefined ? "unmatched" : end <= at ? "orphans" : "owned";
        kinds[kind].add(keyOf(r));
      }
    }
    for (const k of kinds.orphans) { kinds.owned.delete(k); kinds.unmatched.delete(k); }
    const n = (k) => kinds[k].size;
    return [name, { measured: true, snapshots: inside.length, live: n("orphans") + n("owned") + n("unmatched"),
      orphans: n("orphans"), owned: n("owned"), unmatched: n("unmatched") }];
  }));
}

function render(result) {
  const rows = Object.entries(result).map(([name, r]) => (r.measured
    ? `| ${name} | ${r.snapshots} | ${r.live} | ${r.orphans} | ${r.owned} | ${r.unmatched} |`
    : `| ${name} | unmeasured | - | - | - | - |`));
  return ["| Window | Snapshots | Live | Orphans | Owned | Unmatched |", "|---|---|---|---|---|---|", ...rows].join("\n");
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The Compliance row's Before and After cells: distinct orphans of distinct live processes, or the missing observation. */
export function cells(result) {
  const cell = (p) => {
    const r = result[p];
    if (!r) return `unmeasured: no ${p} window in the input`;
    if (!r.measured) return "unmeasured: no snapshot in the window";
    return `${plural(r.orphans, "orphan", "orphans")} of ${r.live} distinct live, ${plural(r.snapshots, "snapshot", "snapshots")}`;
  };
  const unmatched = (p) => (result[p]?.measured ? result[p].unmatched : 0);
  return { item: `${ITEM}: distinct orphan processes`, before: cell("before"), after: cell("after"),
    unmatched: { before: unmatched("before"), after: unmatched("after") } };
}

/** The cells in table order, then the unmatched processes outside them. */
export function formatCells(c) {
  return `${["| Item | Before | After |", "|---|---|---|", `| ${c.item} | ${c.before} | ${c.after} |`].join("\n")}\n`
    + `unmatched live processes, not in the cells: before ${c.unmatched.before}, after ${c.unmatched.after}\n`;
}

function main(argv) {
  const modes = argv.filter((a) => a === "--json" || a === "--cells"), files = argv.filter((a) => !modes.includes(a));
  if (modes.length > 1 || files.length !== 1 || files[0].startsWith("--")) throw new InputError(USAGE);
  let input;
  try { input = JSON.parse(readFileSync(files[0], "utf8")); } catch { throw new InputError("input: can't read it as JSON"); }
  const result = orphanCounts(input);
  const out = { "--json": () => `${JSON.stringify(result, null, 2)}\n`, "--cells": () => formatCells(cells(result)) }[modes[0]];
  process.stdout.write(out ? out() : `${render(result)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e instanceof InputError ? e.message : `orphan-counts: ${e.message}`}\n`);
    process.exitCode = 2;
  }
}
