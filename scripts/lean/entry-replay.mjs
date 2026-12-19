#!/usr/bin/env node
// #2971 (slice 4, for #2482): replays the same observed skill-entry reads against two kit revisions, so a cut to a
// SKILL.md can be priced on real runs: saved = entry reads × (entry bytes before − entry bytes after). Reference reads
// are counted and shown, but never priced, so a saving is attributed to the entry change alone. An estimate only: not
// startup context (context-size.mjs) and not billed tokens. Sizes are UTF-8 bytes on disk.
// Read-only: it reads the logs where they lie and two skills folders, writes only to stdout, and uses no network.
//   node scripts/lean/entry-replay.mjs [--json] --before <skills dir> --after <skills dir> <session log paths...>
// Input: two skills folders, one per kit revision (e.g. `git worktree add` of each revision, then its .agents/skills),
// each holding <skill>/SKILL.md, and session logs in any format usage.mjs reads. Each log file is one session.
// Output (text, or the same as JSON): per skill on both sides, entry reads, before and after entry bytes and the
// estimated bytes saved; the measured total; then, apart, skills absent on either side with their entry reads, and the
// reference reads left out. Only kit skill names (folders in either skills dir) and counts appear: no log text or path.
//   | Skill | Entry reads | Before bytes | After bytes | Saved bytes |
//   | alpha | 3 | 1200 | 900 | 900 |
//   Measured saving: 900 bytes from 3 entry reads. Reference reads excluded: 2.
// Exit 0: report printed. Exit 2: bad arguments, a missing skills folder or a missing log path.
import { existsSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sessionOverlap } from "./session-overlap.mjs";
import { entryBytes } from "./skill-cost.mjs";
import { skillNames } from "./usage.mjs";

const USAGE = "usage: entry-replay.mjs [--json] --before <skills dir> --after <skills dir> <session log paths...>";
export const LABEL = "Entry replay estimate: the same observed entry reads × each revision's entry bytes. Reference reads excluded. Not startup context, not billed tokens.";

const hasEntry = (dir, name) => existsSync(join(dir, name, "SKILL.md"));

/** Per-skill rows and totals from observed reads ({ name: { first, repeat, references } }) and two skills folders. */
export function replay(skills, beforeDir, afterDir) {
  const names = [...new Set([...skillNames(beforeDir), ...skillNames(afterDir)])].sort();
  const before = entryBytes(beforeDir, names);
  const after = entryBytes(afterDir, names);
  const rows = [];
  const absent = [];
  let referencesExcluded = 0;
  for (const name of names) {
    const seen = skills[name] ?? { first: 0, repeat: 0, references: 0 };
    const reads = seen.first + seen.repeat;
    referencesExcluded += seen.references;
    const inBefore = hasEntry(beforeDir, name);
    const inAfter = hasEntry(afterDir, name);
    if (!inBefore || !inAfter) {
      absent.push({ skill: name, entryReads: reads, missing: !inBefore && !inAfter ? "both" : inBefore ? "after" : "before" });
      continue;
    }
    rows.push({ skill: name, entryReads: reads, beforeBytes: before[name], afterBytes: after[name], savedBytes: reads * (before[name] - after[name]) });
  }
  rows.sort((a, b) => b.savedBytes - a.savedBytes || a.skill.localeCompare(b.skill));
  const total = { entryReads: rows.reduce((t, r) => t + r.entryReads, 0), savedBytes: rows.reduce((t, r) => t + r.savedBytes, 0) };
  return { rows, total, absent, referencesExcluded };
}

/** Plain-text report: kit skill names and numbers only. */
export function format(report, sessions) {
  const t = report.total;
  const lines = [
    LABEL,
    `From ${sessions} sessions. Sizes are UTF-8 bytes. Negative saved bytes mean the entry grew.`,
    "",
    "| Skill | Entry reads | Before bytes | After bytes | Saved bytes |",
    "|---|---|---|---|---|",
    ...report.rows.map((r) => `| ${r.skill} | ${r.entryReads} | ${r.beforeBytes} | ${r.afterBytes} | ${r.savedBytes} |`),
    "",
    `Measured saving: ${t.savedBytes} bytes from ${t.entryReads} entry reads. Reference reads excluded: ${report.referencesExcluded}.`,
  ];
  if (report.absent.length) {
    lines.push("", "Absent on a side (not priced, not in the measured saving):", "", "| Skill | Missing in | Entry reads |", "|---|---|---|",
      ...report.absent.map((a) => `| ${a.skill} | ${a.missing} | ${a.entryReads} |`));
  }
  return `${lines.join("\n")}\n`;
}

function parse(argv) {
  const opts = { json: false, before: undefined, after: undefined, paths: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if ((argv[i] === "--before" || argv[i] === "--after") && argv[i + 1]) opts[argv[i].slice(2)] = resolve(argv[++i]);
    else if (argv[i].startsWith("-")) return undefined;
    else opts.paths.push(argv[i]);
  }
  return opts.before && opts.after && opts.paths.length ? opts : undefined;
}

function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (![opts.before, opts.after].every((d) => existsSync(d) && statSync(d).isDirectory())) {
    process.stderr.write("entry-replay: a skills folder does not exist\n");
    return 2;
  }
  const names = [...new Set([...skillNames(opts.before), ...skillNames(opts.after)])].sort();
  let observed;
  try { observed = sessionOverlap(opts.paths, names); } catch (error) {
    process.stderr.write(`entry-replay: ${error.message}\n`);
    return 2;
  }
  const report = replay(observed.skills, opts.before, opts.after);
  process.stdout.write(opts.json ? `${JSON.stringify({ label: LABEL, sessions: observed.sessions, ...report }, null, 2)}\n` : format(report, observed.sessions));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
