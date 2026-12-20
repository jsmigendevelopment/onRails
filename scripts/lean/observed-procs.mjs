#!/usr/bin/env node
// #3092 slice 2 (M1): how many finished sessions left a registered process running, from one saved registry snapshot
// and its liveness evidence. It reads only the one file it is given: it never lists or signals a process, never touches
// a registry and makes no network call. It reports counts and decides nothing: no gate or policy follows from it.
//   node scripts/lean/observed-procs.mjs [--json] <input.json>
// Input: { "snapshot": { "at": "<ISO UTC>", "procs": [ <registry records, as procs.mjs writes them> ],
//                        "live": [ { "pid": 123, "start": "<process start, as procs-sys reads it>" } ] },
//          "sessions": [ { "session": "<session id>", "endedAt": "<ISO UTC>" | null } ] }
// The one supplied snapshot is partitioned by session: each session's registry records go, with the same liveness list
// and snapshot time, through orphan-counts.mjs's orphanCounts (read-only), so liveness and ownership stay the registry's
// own. A session that ended at or before the snapshot is finished; it is affected when any of its records is still
// live, and its live records are its leftover processes. A session with endedAt null is running: it is reported
// separately, with its live processes, and is never in the finished denominator.
// Missing evidence never passes: a session without an endedAt field, or one that ended after the snapshot (the snapshot
// can't show what it left behind), is unavailable. Without a snapshot, or a snapshot with no "procs" registry list or
// no "live" liveness list, every session is unavailable. Unavailable sessions stay out of the measured denominator.
// Output holds counts only: no session ids, pids, commands or paths. Exit 0: report printed. Exit 2: bad input.
// Example (run from the repo root; prints "sessions 1, unavailable 1, finished 0, affected 0 of 0, leftover processes 0"
// and "no liveness evidence supplied: every session is unavailable"):
//   echo '{"snapshot":{"at":"2026-12-11T06:00:00Z","procs":[]},"sessions":[{"session":"s1","endedAt":null}]}' > /tmp/procs.json
//   node scripts/lean/observed-procs.mjs /tmp/procs.json
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InputError as OrphanInputError, orphanCounts } from "./orphan-counts.mjs";

const USAGE = "usage: observed-procs.mjs [--json] <input.json>";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

class InputError extends Error {}

const isUtc = (v) => typeof v === "string" && UTC.test(v) && !Number.isNaN(Date.parse(v));

/** One session checked: { session, endedAt } (endedAt null while running), or { missing } when endedAt is absent. */
function readSession(s, where, seen) {
  if (!s || typeof s !== "object" || Array.isArray(s)) throw new InputError(`${where}: expected an object`);
  if (typeof s.session !== "string" || s.session === "") throw new InputError(`${where}.session: expected an id`);
  if (seen.has(s.session)) throw new InputError(`${where}.session: listed twice`);
  seen.add(s.session);
  if (s.endedAt === undefined) return { session: s.session, missing: true };
  if (s.endedAt !== null && !isUtc(s.endedAt)) throw new InputError(`${where}.endedAt: expected an ISO UTC time ending in Z or null`);
  return { session: s.session, endedAt: s.endedAt };
}

/** Why the snapshot can't be used (missing evidence), or null when it has a time, a registry and liveness. */
function snapshotGap(snap) {
  if (snap === undefined || snap === null) return "snapshot";
  if (typeof snap !== "object" || Array.isArray(snap)) throw new InputError("input.snapshot: expected an object");
  if (!isUtc(snap.at)) throw new InputError("input.snapshot.at: expected an ISO UTC time ending in Z");
  for (const list of ["procs", "live"]) {
    if (snap[list] === undefined || snap[list] === null) return list;
    if (!Array.isArray(snap[list])) throw new InputError(`input.snapshot.${list}: expected a list`);
  }
  return null;
}

/** orphanCounts on one session's share of the snapshot: { live, orphans, owned } for that session. */
function sessionCounts(snap, session) {
  const procs = snap.procs.filter((r) => r && typeof r === "object" && r.session === session.session);
  const { all } = orphanCounts({ snapshots: [{ at: snap.at, procs, live: snap.live }], tasks: [{ session: session.session, endedAt: session.endedAt }] });
  return all;
}

/** The report for a parsed input object. Throws InputError on bad input. */
export function observeProcs(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.sessions)) throw new InputError('input: expected { "snapshot": {}, "sessions": [] }');
  const seen = new Set();
  const sessions = input.sessions.map((s, i) => readSession(s, `input.sessions[${i}]`, seen));
  const gap = snapshotGap(input.snapshot);
  const counts = { sessions: sessions.length, unavailable: 0, finished: 0, affected: 0, leftover: 0, running: 0, runningLive: 0 };
  const at = gap ? null : Date.parse(input.snapshot.at);
  for (const s of sessions) {
    if (gap || s.missing || (s.endedAt !== null && Date.parse(s.endedAt) > at)) { counts.unavailable += 1; continue; }
    let all;
    try { all = sessionCounts(input.snapshot, s); } catch (e) {
      if (e instanceof OrphanInputError) throw new InputError(`input.snapshot: ${e.message}`);
      throw e;
    }
    if (s.endedAt === null) {
      counts.running += 1;
      counts.runningLive += all.owned;
    } else {
      counts.finished += 1;
      if (all.orphans) counts.affected += 1;
      counts.leftover += all.orphans;
    }
  }
  return { counts, evidence: gap ? `no ${gap === "live" ? "liveness" : gap === "procs" ? "registry" : "snapshot"} evidence supplied` : null };
}

/** Plain-text report: counts only. */
export function format(result) {
  const c = result.counts;
  const lines = [`sessions ${c.sessions}, unavailable ${c.unavailable}, finished ${c.finished}, affected ${c.affected} of ${c.finished}, leftover processes ${c.leftover}`];
  if (c.running) lines.push(`running sessions ${c.running}, their live processes ${c.runningLive} (not in the finished count)`);
  if (result.evidence) lines.push(`${result.evidence}: every session is unavailable`);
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
    const result = observeProcs(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`observed-procs: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
