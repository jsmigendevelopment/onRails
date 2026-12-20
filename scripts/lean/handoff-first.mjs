#!/usr/bin/env node
// #3097 slice 4 (M1, docs/lean-core.md): what the first task after startup reads, without counting later work.
// Each log file is one session; a folder is read whole, recursively. Skill-file reads (a skill's SKILL.md or a file
// under its references/, by a Read tool call or a shell command naming it) are taken in log order, as in
// reference-cost.mjs; one call that names the same file twice counts one read of it.
// A session's first task starts at its first entry read (a SKILL.md) and holds every skill-file read after it, entry
// re-reads and any skill's references included, up to the next entry read of a different skill. That read and
// everything after it is the next task: counted only as `laterReads`, never priced or added to the first task.
// A reference read before the first entry read belongs to no task and is counted only as `beforeEntry`.
// Each read is priced at the bytes of the file it opened (kit inventory from reference-cost.mjs, UTF-8 sizes on disk).
// A kit path with no such file counts as `unresolved`. A first task whose skill is outside the kit counts only under
// `unpriced`, never named or sized; a skill outside the kit still ends a first task.
// Startup bytes come from context-size.mjs (measureAll, unchanged) per agent target and stay separate: they are never
// added to a first task. Sessions never chain. Reads only kit-named files, no log text in the output, no network.
// An estimate only: not billed tokens.
//
// Invocation:  node scripts/lean/handoff-first.mjs [--json] [--skills <dir>] [--root <repo>] <session log paths...>
// Example:     node scripts/lean/handoff-first.mjs --json ~/logs/sessions
//              one session reading build (1000 B), two build references (200 B, 100 B), then qa gives
//                | build | 1 | 1 | 1000 | 2 | 300 | 1300 | 1300 |
//              with qa in laterReads and startup bytes printed on their own line.
// JSON:        { label, status: "measured"|"unmeasured", sessions, measuredSessions, endedByNextSkill, endedByLogEnd,
//                skills: { name: { sessions, entryReads, entryBytes, referenceReads, referenceBytes, bytes, perSession } },
//                total: { the same keys }, laterReads, beforeEntry, unresolved, unpriced: { sessions },
//                startup: { "claude-code": bytes, codex: bytes } }
// perSession is bytes / sessions, rounded to a whole byte. Exit 0: report printed with at least one first task.
// Exit 1: report printed, but no entry read was observed (unmeasured, never a zero-cost success).
// Exit 2: bad arguments or a missing log path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { measureAll } from "./context-size.mjs";
import { kitFiles } from "./reference-cost.mjs";
import { callsInLine, skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: handoff-first.mjs [--json] [--skills <dir>] [--root <repo>] <session log paths...>";
const ENTRY = "SKILL.md";
// reference-cost.mjs's SKILL_FILE: the skill and the file inside it, so the read can be looked up in the inventory.
const SKILL_FILE = /(?:^|[\s"'=/])skills\/([A-Za-z0-9_-]+)\/(SKILL\.md|references\/[A-Za-z0-9_./-]+)/g;
const FIELDS = ["sessions", "entryReads", "entryBytes", "referenceReads", "referenceBytes", "bytes", "perSession"];
export const LABEL = "First-task estimate: per session, the first entry read and every skill-file read up to the next skill's entry read, each × the bytes of the file it opened. Startup context is listed apart and never added. Not billed tokens.";

const zero = () => Object.fromEntries(FIELDS.map((f) => [f, 0]));

/** One session's skill-file reads in log order: [{ skill, file, entry }] (raw names; kept internal, never printed). */
export function readSequence(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    for (const call of callsInLine(line)) {
      const seen = new Set();
      for (const where of [call.file, call.command]) {
        if (!where) continue;
        for (const m of where.matchAll(SKILL_FILE)) {
          const file = m[2].replace(/[.]+$/, "");
          const key = `${m[1]}/${file}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ skill: m[1], file, entry: file === ENTRY });
        }
      }
    }
  }
  return out;
}

/** Splits one session's reads: { skill, path (the first task's reads), later, before, ended: "next"|"end"|null }. */
export function firstTask(reads) {
  const start = reads.findIndex((r) => r.entry);
  if (start < 0) return { skill: null, path: [], later: 0, before: reads.length, ended: null };
  const skill = reads[start].skill;
  const next = reads.findIndex((r, i) => i > start && r.entry && r.skill !== skill);
  const stop = next < 0 ? reads.length : next;
  return { skill, path: reads.slice(start, stop), later: reads.length - stop, before: start, ended: next < 0 ? "end" : "next" };
}

/** The report for ordered read sequences (one array per session), priced with `files` (Map "<skill>/<file>" → bytes). */
export function handoffFirst(sequences, files, kit, startup) {
  const skills = {};
  const total = zero();
  const unpriced = { sessions: 0 };
  let measuredSessions = 0;
  let endedByNextSkill = 0;
  let endedByLogEnd = 0;
  let laterReads = 0;
  let beforeEntry = 0;
  let unresolved = 0;
  for (const reads of sequences) {
    const task = firstTask(reads);
    beforeEntry += task.before;
    laterReads += task.later;
    if (!task.skill) continue;
    measuredSessions += 1;
    if (task.ended === "next") endedByNextSkill += 1; else endedByLogEnd += 1;
    if (!kit.has(task.skill)) { unpriced.sessions += 1; continue; }
    const row = (skills[task.skill] ??= zero());
    row.sessions += 1;
    total.sessions += 1;
    for (const r of task.path) {
      const key = `${r.skill}/${r.file}`;
      if (!kit.has(r.skill) || !files.has(key)) { unresolved += 1; continue; }
      const size = files.get(key);
      const [count, bytes] = r.entry ? ["entryReads", "entryBytes"] : ["referenceReads", "referenceBytes"];
      for (const t of [row, total]) { t[count] += 1; t[bytes] += size; t.bytes += size; }
    }
  }
  for (const r of [...Object.values(skills), total]) r.perSession = r.sessions ? Math.round(r.bytes / r.sessions) : 0;
  const sorted = Object.fromEntries(Object.keys(skills).sort().map((n) => [n, skills[n]]));
  return {
    label: LABEL,
    status: measuredSessions ? "measured" : "unmeasured",
    sessions: sequences.length,
    measuredSessions,
    endedByNextSkill,
    endedByLogEnd,
    skills: sorted,
    total,
    laterReads,
    beforeEntry,
    unresolved,
    unpriced,
    startup,
  };
}

/** Startup bytes per agent target, from context-size.mjs at `root`. */
export function startupBytes(root) {
  return Object.fromEntries(measureAll(root).targets.map((t) => [t.target, t.bytes]));
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Reads the session logs under `paths`, prices them against the kit at `skillsDir`, startup from `root`. */
export function handoffFirstLogs(paths, skillsDir, root) {
  const sessions = paths.flatMap((p) => logFiles(resolve(p)));
  const sequences = sessions.map((f) => readSequence(readFileSync(f, "utf8")));
  const names = skillNames(skillsDir);
  return handoffFirst(sequences, kitFiles(skillsDir, names), new Set(names), startupBytes(root));
}

/** Plain-text report: kit skill names, counts and byte sizes only. */
export function format(report) {
  const line = (name, r) => `| ${name} | ${FIELDS.map((f) => r[f]).join(" | ")} |`;
  const startup = `Startup bytes, apart: ${Object.entries(report.startup).map(([t, b]) => `${t} ${b}`).join(", ")}.`;
  if (report.status !== "measured") {
    return [LABEL, "", `Unmeasured: no skill entry read observed in ${report.sessions} sessions.`, startup, ""].join("\n");
  }
  return [
    LABEL,
    `${report.measuredSessions} of ${report.sessions} sessions had a first task: ${report.endedByNextSkill} ended at another skill's entry read, ${report.endedByLogEnd} at the end of the log. Sizes are UTF-8 bytes.`,
    "",
    "| First skill | Sessions | Entry reads | Entry bytes | Reference reads | Reference bytes | Bytes | Per session |",
    "|---|---|---|---|---|---|---|---|",
    ...Object.entries(report.skills).map(([n, r]) => line(n, r)),
    line("total", report.total),
    "",
    `Not counted: ${report.laterReads} later reads, ${report.beforeEntry} reads before any entry read, ${report.unresolved} unresolved reads, ${report.unpriced.sessions} first tasks outside the kit.`,
    startup,
    "",
  ].join("\n");
}

function main(argv) {
  let json = false;
  let skillsDir = join(REPO, ".agents/skills");
  let root = REPO;
  const paths = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--skills" && argv[i + 1]) skillsDir = argv[++i];
    else if (argv[i] === "--root" && argv[i + 1]) root = argv[++i];
    else if (argv[i].startsWith("-")) throw new Error(USAGE);
    else paths.push(argv[i]);
  }
  if (!paths.length) throw new Error(USAGE);
  const report = handoffFirstLogs(paths, skillsDir, root);
  process.stdout.write(json ? `${JSON.stringify(report)}\n` : format(report));
  return report.status === "measured" ? 0 : 1;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
