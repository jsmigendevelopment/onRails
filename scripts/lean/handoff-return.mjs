#!/usr/bin/env node
// #3097 slice 2 (M1, docs/lean-core.md): the cost of returning to a skill already read earlier in the same session.
// Each log file is one session; a folder is read whole, recursively. A full entry read is a read of a skill's SKILL.md
// (a Read tool call or a shell command naming it), as in session-overlap.mjs. Entry reads are taken in log order and
// each one is exactly one of:
//   - first:     the skill's first entry read in this session;
//   - immediate: the same skill as the session's previous entry read (an immediate repeat, no other skill between);
//   - return:    a skill read earlier in this session, with another skill's entry read in between.
// Each read is priced at its destination's installed entry bytes (skill-cost.mjs's entryBytes, UTF-8 bytes on disk).
// Sessions never chain: the first read of every session is a first read. Reference reads and commands (the Skill tool,
// slash commands) add no bytes and are not skill changes. A skill outside the kit still separates two reads, but is
// counted only in `unpriced`, never named or sized. An estimate only: not startup context and not billed tokens.
// Output holds kit skill names, counts and bytes only: no log text, paths or project names. Read-only, no network.
//
// Invocation:  node scripts/lean/handoff-return.mjs [--json] [--skills <dir>] <session log paths...>
// Example:     node scripts/lean/handoff-return.mjs --json ~/logs/sessions
//              one session reading build (1000 B), build, qa (300 B), build gives
//                | build | 1000 | 1 | 1 | 1 | 1000 | 1000 | 1000 |
//                | qa | 300 | 1 | 0 | 0 | 300 | 0 | 0 |
// JSON:        { label, status: "measured"|"unmeasured", sessions, measuredSessions, returnSessions, entryReads,
//                skills: { name: { entryBytes, first, immediate, returns, firstBytes, immediateBytes, returnBytes } },
//                total: { first, immediate, returns, firstBytes, immediateBytes, returnBytes },
//                unpriced: { first, immediate, returns } }
// Exit 0: report printed with at least one observed entry read. Exit 1: report printed, but no entry read was
// observed (unmeasured, never a zero-cost success). Exit 2: bad arguments or a missing log path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { entryBytes } from "./skill-cost.mjs";
import { callsInLine, skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: handoff-return.mjs [--json] [--skills <dir>] <session log paths...>";
const ENTRY_FILE = /(?:^|[\s"'=/])skills\/([A-Za-z0-9_-]+)\/SKILL\.md/g;
const KINDS = ["first", "immediate", "returns"];
const BYTES = { first: "firstBytes", immediate: "immediateBytes", returns: "returnBytes" };
const FIELDS = [...KINDS, ...KINDS.map((k) => BYTES[k])];
export const LABEL = "Return estimate: entry reads per session in order, a return (skill read before, another skill between) apart from first reads and immediate repeats, each × the destination's installed entry bytes. Not startup context, not billed tokens.";

const zero = (fields) => Object.fromEntries(fields.map((f) => [f, 0]));

/** Every skill whose SKILL.md one session's log reads, in log order (raw folder names; kept internal, never printed). */
export function entrySequence(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    for (const call of callsInLine(line)) {
      for (const where of [call.file, call.command]) {
        if (where) for (const m of where.matchAll(ENTRY_FILE)) out.push(m[1]);
      }
    }
  }
  return out;
}

/** Classifies one session's ordered entry reads: [{ skill, kind }] with kind first | immediate | returns. */
export function classify(sequence) {
  const seen = new Set();
  let previous;
  return sequence.map((skill) => {
    const kind = !seen.has(skill) ? "first" : skill === previous ? "immediate" : "returns";
    seen.add(skill);
    previous = skill;
    return { skill, kind };
  });
}

/** The report for ordered entry sequences (one array per session), priced with `bytes` ({ kit skill: entry bytes }). */
export function handoffReturn(sequences, bytes) {
  const skills = {};
  const total = zero(FIELDS);
  const unpriced = zero(KINDS);
  let measuredSessions = 0;
  let returnSessions = 0;
  let entryReads = 0;
  for (const sequence of sequences) {
    const reads = classify(sequence);
    if (reads.length) measuredSessions += 1;
    if (reads.some((r) => r.kind === "returns")) returnSessions += 1;
    entryReads += reads.length;
    for (const { skill, kind } of reads) {
      if (!Object.hasOwn(bytes, skill)) { unpriced[kind] += 1; continue; }
      const row = (skills[skill] ??= { entryBytes: bytes[skill], ...zero(FIELDS) });
      row[kind] += 1;
      row[BYTES[kind]] += bytes[skill];
      total[kind] += 1;
      total[BYTES[kind]] += bytes[skill];
    }
  }
  const sorted = Object.fromEntries(Object.keys(skills).sort().map((n) => [n, skills[n]]));
  return {
    label: LABEL,
    status: entryReads ? "measured" : "unmeasured",
    sessions: sequences.length,
    measuredSessions,
    returnSessions,
    entryReads,
    skills: sorted,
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
export function handoffReturnLogs(paths, skillsDir) {
  const files = paths.flatMap((p) => logFiles(resolve(p)));
  const sequences = files.map((f) => entrySequence(readFileSync(f, "utf8")));
  return handoffReturn(sequences, entryBytes(skillsDir, skillNames(skillsDir)));
}

/** Plain-text report: kit skill names, counts and byte sizes only. */
export function format(report) {
  const line = (name, r, size) => `| ${name} | ${size} | ${FIELDS.map((f) => r[f]).join(" | ")} |`;
  const u = report.unpriced;
  if (report.status !== "measured") {
    return [LABEL, "", `Unmeasured: no skill entry read observed in ${report.sessions} sessions.`, ""].join("\n");
  }
  return [
    LABEL,
    `${report.entryReads} entry reads in ${report.measuredSessions} of ${report.sessions} sessions; ${report.returnSessions} sessions returned to an earlier skill. Sizes are UTF-8 bytes.`,
    "",
    "| Skill | Entry bytes | First reads | Immediate repeats | Returns | First bytes | Immediate bytes | Return bytes |",
    "|---|---|---|---|---|---|---|---|",
    ...Object.entries(report.skills).map(([n, r]) => line(n, r, r.entryBytes)),
    line("total", report.total, "-"),
    "",
    `Unpriced entry reads (skill not in the kit): ${u.first} first, ${u.immediate} immediate, ${u.returns} returns.`,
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
  const report = handoffReturnLogs(paths, skillsDir);
  process.stdout.write(json ? `${JSON.stringify(report)}\n` : format(report));
  return report.status === "measured" ? 0 : 1;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
