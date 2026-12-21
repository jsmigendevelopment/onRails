#!/usr/bin/env node
// #3097 slice 3 (M1, docs/lean-core.md): reference reads shared by more than one skill path.
// Each log file is one session; a folder is read whole, recursively. Skill-file reads (a skill's SKILL.md or a file
// under its references/, by a Read tool call or a shell command naming it) are taken in log order, as in
// reference-cost.mjs; one call that names the same file twice counts one read of it.
// A reference read's preceding context is the skill of the session's latest entry read (a SKILL.md) before it.
// Sessions never chain: each session starts with no context. A reference read with no entry read before it in its
// session is unpaired: counted apart (`unpaired`), never attributed to a context.
// Each paired read is counted once, in its reference's total, and once under the context it followed, so a reference
// read after build in one session and after qa in another has 2 reads and 2 contexts, never 4 reads.
// A reference is shared when its paired reads followed more than one distinct context. A known reference is a file
// under a kit skill's references/ (kit inventory from reference-cost.mjs, UTF-8 sizes on disk); any other reference
// path counts only as `unresolved`. A context skill outside the kit still counts as a context, but only under
// `otherContexts`, never named. An estimate only: not startup context and not billed tokens.
// Output holds kit names (skill and reference file name), counts and bytes only: no log text, paths or project
// names. Read-only, no network.
//
// Invocation:  node scripts/lean/handoff-common.mjs [--json] [--skills <dir>] <session log paths...>
// Example:     node scripts/lean/handoff-common.mjs --json ~/logs/sessions
//              one session reading build then qa's testing.md (200 B), another reading ask then qa's testing.md, gives
//                | qa:testing.md | 200 | 2 | 2 | 400 | 0 | 0 | ask 1, build 1 |
// JSON:        { label, status: "measured"|"unmeasured", sessions, measuredSessions,
//                references: { "<skill>:<file>": { size, contexts, reads, readBytes, unpaired, unpairedBytes,
//                  precededBy: { kit skill: reads }, otherContexts } },
//                shared: { references, reads, readBytes }, total: { references, reads, readBytes, unpaired,
//                unpairedBytes }, unresolved }
// contexts counts distinct preceding skills, kit or not; otherContexts counts the reads after a skill outside the kit.
// Exit 0: report printed with at least one paired reference read. Exit 1: report printed, but no paired reference
// read was observed (unmeasured, never a zero-cost success). Exit 2: bad arguments or a missing log path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { kitFiles } from "./reference-cost.mjs";
import { callsInLine, skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: handoff-common.mjs [--json] [--skills <dir>] <session log paths...>";
const ENTRY = "SKILL.md";
const REFS = "references/";
// reference-cost.mjs's SKILL_FILE: the skill and the file inside it, so the read can be looked up in the inventory.
const SKILL_FILE = /(?:^|[\s"'=/])skills\/([A-Za-z0-9_-]+)\/(SKILL\.md|references\/[A-Za-z0-9_./-]+)/g;
export const LABEL = "Shared-reference estimate: each reference read attributed to the skill whose entry was read last before it in the same session, counted once per observed read × the bytes of the file it opened. Reads before any entry read stay apart. Not startup context, not billed tokens.";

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

/** One session's reference reads with their preceding context: [{ skill, file, context }] (context null = unpaired). */
export function attribute(reads) {
  let context = null;
  const out = [];
  for (const r of reads) {
    if (r.entry) context = r.skill;
    else out.push({ skill: r.skill, file: r.file, context });
  }
  return out;
}

/** The report for ordered read sequences (one array per session), priced with `files` (Map "<skill>/<file>" → bytes). */
export function handoffCommon(sequences, files, kit) {
  const refs = new Map();
  let measuredSessions = 0;
  let unresolved = 0;
  for (const reads of sequences) {
    let paired = false;
    for (const r of attribute(reads)) {
      const key = `${r.skill}/${r.file}`;
      if (!kit.has(r.skill) || !files.has(key)) { unresolved += 1; continue; }
      const size = files.get(key);
      const name = `${r.skill}:${r.file.slice(REFS.length)}`;
      const row = refs.get(name) ?? { size, seen: new Set(), reads: 0, readBytes: 0, unpaired: 0, unpairedBytes: 0, precededBy: {}, otherContexts: 0 };
      refs.set(name, row);
      if (r.context === null) { row.unpaired += 1; row.unpairedBytes += size; continue; }
      paired = true;
      row.seen.add(r.context);
      row.reads += 1;
      row.readBytes += size;
      if (kit.has(r.context)) row.precededBy[r.context] = (row.precededBy[r.context] ?? 0) + 1;
      else row.otherContexts += 1;
    }
    if (paired) measuredSessions += 1;
  }
  const references = {};
  const shared = { references: 0, reads: 0, readBytes: 0 };
  const total = { references: 0, reads: 0, readBytes: 0, unpaired: 0, unpairedBytes: 0 };
  for (const name of [...refs.keys()].sort()) {
    const { seen, precededBy, ...r } = refs.get(name);
    const sortedBy = Object.fromEntries(Object.keys(precededBy).sort().map((k) => [k, precededBy[k]]));
    const row = { size: r.size, contexts: seen.size, reads: r.reads, readBytes: r.readBytes, unpaired: r.unpaired, unpairedBytes: r.unpairedBytes, precededBy: sortedBy, otherContexts: r.otherContexts };
    references[name] = row;
    if (row.reads) total.references += 1;
    total.reads += row.reads;
    total.readBytes += row.readBytes;
    total.unpaired += row.unpaired;
    total.unpairedBytes += row.unpairedBytes;
    if (row.contexts > 1) { shared.references += 1; shared.reads += row.reads; shared.readBytes += row.readBytes; }
  }
  return {
    label: LABEL,
    status: total.reads ? "measured" : "unmeasured",
    sessions: sequences.length,
    measuredSessions,
    references,
    shared,
    total,
    unresolved,
  };
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Reads the session logs under `paths` and prices them against the kit at `skillsDir`. */
export function handoffCommonLogs(paths, skillsDir) {
  const sessions = paths.flatMap((p) => logFiles(resolve(p)));
  const sequences = sessions.map((f) => readSequence(readFileSync(f, "utf8")));
  const names = skillNames(skillsDir);
  return handoffCommon(sequences, kitFiles(skillsDir, names), new Set(names));
}

/** Plain-text report: kit names, counts and byte sizes only. */
export function format(report) {
  if (report.status !== "measured") {
    return [LABEL, "", `Unmeasured: no reference read after an entry read observed in ${report.sessions} sessions; ${report.total.unpaired} unpaired reads.`, ""].join("\n");
  }
  const by = (r) => [...Object.entries(r.precededBy).map(([s, n]) => `${s} ${n}`), ...(r.otherContexts ? [`other ${r.otherContexts}`] : [])].join(", ") || "-";
  const s = report.shared;
  const t = report.total;
  return [
    LABEL,
    `${t.reads} paired reference reads of ${t.references} references in ${report.measuredSessions} of ${report.sessions} sessions; ${s.references} references shared by more than one skill path (${s.reads} reads, ${s.readBytes} bytes). Sizes are UTF-8 bytes.`,
    "",
    "| Reference | Size | Contexts | Reads | Read bytes | Unpaired | Unpaired bytes | Preceded by |",
    "|---|---|---|---|---|---|---|---|",
    ...Object.entries(report.references).map(([n, r]) => `| ${n} | ${r.size} | ${r.contexts} | ${r.reads} | ${r.readBytes} | ${r.unpaired} | ${r.unpairedBytes} | ${by(r)} |`),
    `| total | - | - | ${t.reads} | ${t.readBytes} | ${t.unpaired} | ${t.unpairedBytes} | - |`,
    "",
    `Not counted: ${report.unresolved} unresolved reference reads.`,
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
  const report = handoffCommonLogs(paths, skillsDir);
  process.stdout.write(json ? `${JSON.stringify(report)}\n` : format(report));
  return report.status === "measured" ? 0 : 1;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
