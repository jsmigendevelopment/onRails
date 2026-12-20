#!/usr/bin/env node
// #3056 slice 4 (M1, for #2482): finds skill references opened more than once during one task, so a lean cut can tell
// whether moving detail into references saves bytes or just makes agents reopen the same file. Within one session, the
// first read of each reference is a first read; every later read of that same reference in that session is a repeat.
// The count resets per session and per reference. Calls come from usage.mjs (callsInLine); sizes and the inventory come
// from reference-cost.mjs (kitFiles, countCall), both used read-only. Entry (SKILL.md) reads are counted on their own
// and never enter first or repeated bytes (repeat-cost.mjs prices those). An estimate only: not startup context, not
// billed tokens.
// A path not in the kit inventory (a missing file, `..`, a skill outside the kit) counts as `unresolved` and stays out
// of the measured denominator (referenceReads). With no reference read priced the result is `unavailable` (first and
// repeated bytes null), never zero.
// Read-only: it reads the logs where they lie and the skills folder, writes only to stdout, and uses no network.
//   node scripts/lean/reference-repeat.mjs [--json] [--skills <dir>] <session log paths...>
// Input: a skills folder (<skill>/SKILL.md, <skill>/references/**; default .agents/skills) and session logs in any
// format usage.mjs reads. Each log file is one session (one task); a folder is read whole, recursively. No timed
// comparison: logs are replayed whole, so no day boundary applies.
// Output (text, or the same as JSON): per skill, status, reference reads, first and repeated reads and bytes, entry
// reads and bytes, unresolved; then the total and each kit reference that was reopened. Only kit skill names, kit
// reference paths and counts appear: no log text and no path from a log that is not in the inventory.
//   | Skill | Status | Reference reads | First reads | First bytes | Repeated reads | Repeated bytes | Entry reads | Entry bytes | Unresolved |
//   | alpha | measured | 4 | 2 | 600 | 2 | 600 | 0 | 0 | 0 |
//   Measured: 600 first and 600 repeated bytes from 4 reference reads in 2 sessions. Unresolved: 0.
// Exit 0: report printed (also when unavailable). Exit 2: bad arguments, a missing skills folder or a missing log path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { countCall, emptyCosts, kitFiles } from "./reference-cost.mjs";
import { callsInLine, skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: reference-repeat.mjs [--json] [--skills <dir>] <session log paths...>";
const ENTRY = "/SKILL.md";
const FIELDS = ["referenceReads", "firstReads", "firstBytes", "repeatedReads", "repeatedBytes", "entryReads", "entryBytes", "unresolved"];
export const LABEL = "Reference repeat estimate: reference reads per session × the bytes of the file opened, first reads apart from repeats. Entry reads separate. Not startup context, not billed tokens.";

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Status and nulls follow the measured denominator: no priced reference read means unavailable, not zero. */
function finish(r) {
  const measured = r.referenceReads > 0;
  return { status: measured ? "measured" : "unavailable", ...r, firstBytes: measured ? r.firstBytes : null, repeatedBytes: measured ? r.repeatedBytes : null };
}

/** The kit references one call read, found with countCall against a one-file inventory per reference of that skill. */
function referencesIn(call, refsBySkill, files) {
  const all = emptyCosts([...refsBySkill.keys()]);
  countCall(all, files, call);
  const hit = [];
  for (const [skill, refs] of refsBySkill) {
    if (!all[skill].referenceReads) continue;
    for (const key of refs) {
      const one = emptyCosts([skill]);
      countCall(one, new Map([[key, files.get(key)]]), call);
      if (one[skill].referenceReads) hit.push(key);
    }
  }
  return { hit, entry: all };
}

/** Per-skill first and repeated reference reads, per-reference repeats, and the total across every session log. */
export function referenceRepeat(paths, dir) {
  const names = skillNames(dir);
  const files = kitFiles(dir, names);
  const refsBySkill = new Map(names.map((n) => [n, [...files.keys()].filter((k) => k.startsWith(`${n}/`) && !k.endsWith(ENTRY))]));
  const rows = Object.fromEntries(names.map((n) => [n, Object.fromEntries(FIELDS.map((f) => [f, 0]))]));
  const refs = {};
  let sessions = 0;
  for (const file of paths.flatMap((p) => logFiles(resolve(p)))) {
    sessions += 1;
    const seen = new Set(); // reset per session: the first read of each reference here is a first read
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      for (const call of callsInLine(line)) {
        const { hit, entry } = referencesIn(call, refsBySkill, files);
        for (const n of names) {
          rows[n].entryReads += entry[n].entryReads;
          rows[n].entryBytes += entry[n].entryBytes;
          rows[n].unresolved += entry[n].unresolved;
        }
        for (const key of hit) {
          const skill = key.slice(0, key.indexOf("/"));
          const size = files.get(key);
          const ref = (refs[key] ??= { bytes: size, sessions: 0, firstReads: 0, repeatedReads: 0, repeatedBytes: 0 });
          const row = rows[skill];
          row.referenceReads += 1;
          if (seen.has(key)) {
            row.repeatedReads += 1; row.repeatedBytes += size;
            ref.repeatedReads += 1; ref.repeatedBytes += size;
          } else {
            seen.add(key);
            row.firstReads += 1; row.firstBytes += size;
            ref.firstReads += 1; ref.sessions += 1;
          }
        }
      }
    }
  }
  const skills = Object.fromEntries(names.map((n) => [n, finish(rows[n])]));
  const total = finish(Object.fromEntries(FIELDS.map((f) => [f, Object.values(rows).reduce((t, r) => t + r[f], 0)])));
  const repeated = Object.fromEntries(Object.entries(refs).filter(([, r]) => r.repeatedReads > 0).sort(([a], [b]) => a.localeCompare(b)));
  return { label: LABEL, sessions, skills, total, repeated };
}

/** Plain-text report: kit skill names, kit reference paths and numbers only. */
export function format(report) {
  const t = report.total;
  const cell = (v) => (v === null ? "unavailable" : v);
  const line = (name, r) => `| ${name} | ${r.status} | ${r.referenceReads} | ${r.firstReads} | ${cell(r.firstBytes)} | ${r.repeatedReads} | ${cell(r.repeatedBytes)} | ${r.entryReads} | ${r.entryBytes} | ${r.unresolved} |`;
  const reopened = Object.entries(report.repeated);
  return [
    LABEL,
    `From ${report.sessions} sessions. Sizes are UTF-8 bytes. Counts reset per session and per reference.`,
    "",
    "| Skill | Status | Reference reads | First reads | First bytes | Repeated reads | Repeated bytes | Entry reads | Entry bytes | Unresolved |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...Object.entries(report.skills).map(([n, r]) => line(n, r)),
    "",
    t.status === "measured"
      ? `Measured: ${t.firstBytes} first and ${t.repeatedBytes} repeated bytes from ${t.referenceReads} reference reads in ${report.sessions} sessions. Unresolved: ${t.unresolved}.`
      : `Measured: unavailable (0 reference reads priced). Unresolved: ${t.unresolved}.`,
    "",
    ...(reopened.length
      ? ["| Reopened reference | Bytes | Sessions | First reads | Repeated reads | Repeated bytes |", "|---|---|---|---|---|---|",
        ...reopened.map(([k, r]) => `| ${k} | ${r.bytes} | ${r.sessions} | ${r.firstReads} | ${r.repeatedReads} | ${r.repeatedBytes} |`), ""]
      : ["No reference was reopened within a session.", ""]),
  ].join("\n");
}

function main(argv) {
  let json = false;
  let skillsDir = join(REPO, ".agents/skills");
  let bad = false;
  const paths = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--skills" && argv[i + 1]) skillsDir = resolve(argv[++i]);
    else if (argv[i].startsWith("-")) bad = true;
    else paths.push(argv[i]);
  }
  if (bad || !paths.length) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (!existsSync(skillsDir) || !statSync(skillsDir).isDirectory()) {
    process.stderr.write("reference-repeat: the skills folder does not exist\n");
    return 2;
  }
  let report;
  try { report = referenceRepeat(paths, skillsDir); } catch (error) {
    process.stderr.write(`reference-repeat: ${error.message}\n`);
    return 2;
  }
  process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
