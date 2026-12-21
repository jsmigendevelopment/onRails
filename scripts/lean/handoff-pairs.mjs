#!/usr/bin/env node
// #3097 slice 1 (M1, docs/lean-core.md): rank consecutive skill changes by bytes read. Each log file is one session; a
// folder is read whole, recursively. Entry reads (a skill's SKILL.md, read with the Read tool or named in a shell
// command) are taken in log order with handoff-return.mjs's entrySequence. A change is two consecutive entry reads of
// different skills in the same session (from -> to); an immediate repeat of the same skill is not a change and is
// counted only in `repeats`. Each change is priced at its destination's installed entry bytes (skill-cost.mjs's
// entryBytes, UTF-8 bytes on disk). Sessions never chain: the last skill of one session and the first of the next are
// not a change. A change to or from a skill outside the kit counts only in `unpriced`, never named or sized. Reference
// reads and commands (the Skill tool, slash commands) add no bytes and are not changes. An estimate only: not startup
// context and not billed tokens. Pairs rank by bytes, then changes, then skill names.
// Output holds kit skill names, counts and bytes only: no log text, paths or project names. Read-only, no network.
//
// Invocation:  node scripts/lean/handoff-pairs.mjs [--json] [--skills <dir>] <session log paths...>
// Example:     node scripts/lean/handoff-pairs.mjs --json ~/logs/sessions
//              one session reading build (1000 B), qa (300 B), build and another opening with qa gives
//                | 1 | qa → build | 1 | 1000 | 1000 |
//                | 2 | build → qa | 1 | 300 | 300 |
// JSON:        { label, status: "measured"|"unmeasured", sessions, measuredSessions, changeSessions, entryReads, repeats,
//                pairs: [{ from, to, changes, entryBytes, bytes }] (ranked), total: { changes, bytes },
//                unpriced: { changes } }
// Exit 0: report printed with at least one observed entry read. Exit 1: report printed, but no entry read was
// observed (unmeasured, never a zero-cost success). Exit 2: bad arguments or a missing log path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { entrySequence } from "./handoff-return.mjs";
import { entryBytes } from "./skill-cost.mjs";
import { skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: handoff-pairs.mjs [--json] [--skills <dir>] <session log paths...>";
export const LABEL = "Skill change estimate: consecutive entry reads of different skills in one session, ranked by changes × the destination's installed entry bytes. Not startup context, not billed tokens.";

/** One session's consecutive skill changes, in order: [[from, to]]. Immediate repeats are not changes. */
export function pairsOf(sequence) {
  const out = [];
  for (let i = 1; i < sequence.length; i += 1) {
    if (sequence[i] !== sequence[i - 1]) out.push([sequence[i - 1], sequence[i]]);
  }
  return out;
}

const rank = (a, b) => b.bytes - a.bytes || b.changes - a.changes || a.from.localeCompare(b.from) || a.to.localeCompare(b.to);

/** The report for ordered entry sequences (one array per session), priced with `bytes` ({ kit skill: entry bytes }). */
export function handoffPairs(sequences, bytes) {
  const pairs = new Map();
  const total = { changes: 0, bytes: 0 };
  const unpriced = { changes: 0 };
  let measuredSessions = 0;
  let changeSessions = 0;
  let entryReads = 0;
  let repeats = 0;
  for (const sequence of sequences) {
    const changes = pairsOf(sequence);
    if (sequence.length) measuredSessions += 1;
    if (changes.length) changeSessions += 1;
    entryReads += sequence.length;
    repeats += Math.max(0, sequence.length - 1 - changes.length);
    for (const [from, to] of changes) {
      if (!Object.hasOwn(bytes, from) || !Object.hasOwn(bytes, to)) { unpriced.changes += 1; continue; }
      const key = `${from}\0${to}`;
      const row = pairs.get(key) ?? { from, to, changes: 0, entryBytes: bytes[to], bytes: 0 };
      row.changes += 1;
      row.bytes += bytes[to];
      pairs.set(key, row);
      total.changes += 1;
      total.bytes += bytes[to];
    }
  }
  return {
    label: LABEL,
    status: entryReads ? "measured" : "unmeasured",
    sessions: sequences.length,
    measuredSessions,
    changeSessions,
    entryReads,
    repeats,
    pairs: [...pairs.values()].sort(rank),
    total,
    unpriced,
  };
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Reads the session logs under `paths` and prices them against the kit at `skillsDir`. */
export function handoffPairsLogs(paths, skillsDir) {
  const files = paths.flatMap((p) => logFiles(resolve(p)));
  const sequences = files.map((f) => entrySequence(readFileSync(f, "utf8")));
  return handoffPairs(sequences, entryBytes(skillsDir, skillNames(skillsDir)));
}

/** Plain-text report: kit skill names, counts and byte sizes only. */
export function format(report) {
  if (report.status !== "measured") {
    return [LABEL, "", `Unmeasured: no skill entry read observed in ${report.sessions} sessions.`, ""].join("\n");
  }
  return [
    LABEL,
    `${report.total.changes + report.unpriced.changes} skill changes in ${report.changeSessions} of ${report.sessions} sessions (${report.entryReads} entry reads in ${report.measuredSessions} sessions, ${report.repeats} immediate repeats). Sizes are UTF-8 bytes.`,
    "",
    "| Rank | Change | Changes | Destination entry bytes | Bytes |",
    "|---|---|---|---|---|",
    ...report.pairs.map((p, i) => `| ${i + 1} | ${p.from} → ${p.to} | ${p.changes} | ${p.entryBytes} | ${p.bytes} |`),
    `| total | - | ${report.total.changes} | - | ${report.total.bytes} |`,
    "",
    `Unpriced changes (a skill not in the kit): ${report.unpriced.changes}.`,
    "",
  ].join("\n");
}

function main(argv) {
  let json = false;
  let skillsDir = join(REPO, ".agents/skills");
  const paths = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--skills" && argv[i + 1]) skillsDir = argv[++i];
    else if (argv[i].startsWith("-")) throw new Error(USAGE);
    else paths.push(argv[i]);
  }
  if (!paths.length) throw new Error(USAGE);
  const report = handoffPairsLogs(paths, skillsDir);
  process.stdout.write(json ? `${JSON.stringify(report)}\n` : format(report));
  return report.status === "measured" ? 0 : 1;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
