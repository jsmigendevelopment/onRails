#!/usr/bin/env node
// #3056 slice 2 (M1, docs/lean-core.md): compares the complete skill-file read path of the same task before and after
// a move (detail moved from a SKILL.md into references). Each old task log is priced against the old kit tree and its
// paired new task log against the new tree, both with reference-cost.mjs: required reads = entry bytes + reference bytes.
// The paired result is new − old summed over measured pairs (positive = the task now reads more).
// An estimate only: not startup context, not billed tokens. Sizes are UTF-8 bytes on disk.
// Pairing: each log file is one task, paired by its path relative to its logs folder (old/t1.jsonl ↔ new/t1.jsonl).
// A task on one side only is unmatched and stays out of the paired result. A pair where either log has a read that
// reference-cost.mjs cannot price (unresolved: missing file, path outside the inventory) is unavailable: no observed
// size for that read, so the pair stays out of the measured denominator. No measured pair = result unavailable.
// Counts only: no task name, log text or path is printed.
// Read-only: it reads the logs where they lie and two skills folders, writes only to stdout, and uses no network.
//   node scripts/lean/read-paths.mjs [--json] --old-skills <dir> --old-logs <dir> --new-skills <dir> --new-logs <dir>
// Input: two skills folders, one per kit revision (e.g. `git worktree add` of each revision, then its .agents/skills),
// each holding <skill>/SKILL.md and <skill>/references/**, and two folders of task logs in any format usage.mjs reads.
// Output (text, or the same as JSON):
//   { label, status: "measured"|"unavailable", pairs: { measured, unavailable, unmatchedOld, unmatchedNew },
//     measured: { oldBytes, newBytes, changeBytes } | null }
// Exit 0: report printed (also when the result is unavailable). Exit 2: bad arguments or a missing folder.
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { referenceCost } from "./reference-cost.mjs";

const USAGE = "usage: read-paths.mjs [--json] --old-skills <dir> --old-logs <dir> --new-skills <dir> --new-logs <dir>";
export const LABEL = "Paired read-path estimate: each task's entry + reference bytes, old log on the old tree, new log on the new tree. Not startup context, not billed tokens.";
const FLAGS = { "--old-skills": "oldSkills", "--old-logs": "oldLogs", "--new-skills": "newSkills", "--new-logs": "newLogs" };

/** Task log files under `dir`, keyed by their path relative to it. */
export function taskLogs(dir) {
  const out = new Map();
  const walk = (d) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else out.set(relative(dir, p), p);
    }
  };
  walk(dir);
  return out;
}

/** Required reads of one task log priced on one tree: { bytes, unresolved }, from reference-cost.mjs totals. */
export function pathCost(log, skillsDir) {
  const t = referenceCost([log], skillsDir).totals;
  return { bytes: t.entryBytes + t.referenceBytes, unresolved: t.unresolved };
}

/** The paired comparison across two (skills dir, logs dir) sides. */
export function readPaths({ oldSkills, oldLogs, newSkills, newLogs }) {
  const before = taskLogs(oldLogs);
  const after = taskLogs(newLogs);
  const pairs = { measured: 0, unavailable: 0, unmatchedOld: 0, unmatchedNew: 0 };
  let oldBytes = 0;
  let newBytes = 0;
  for (const [task, log] of before) {
    if (!after.has(task)) { pairs.unmatchedOld += 1; continue; }
    const o = pathCost(log, oldSkills);
    const n = pathCost(after.get(task), newSkills);
    if (o.unresolved || n.unresolved) { pairs.unavailable += 1; continue; }
    pairs.measured += 1;
    oldBytes += o.bytes;
    newBytes += n.bytes;
  }
  for (const task of after.keys()) if (!before.has(task)) pairs.unmatchedNew += 1;
  const measured = pairs.measured ? { oldBytes, newBytes, changeBytes: newBytes - oldBytes } : null;
  return { label: LABEL, status: measured ? "measured" : "unavailable", pairs, measured };
}

/** Plain-text report: counts only. */
export function format(report) {
  const p = report.pairs;
  const m = report.measured;
  return [
    LABEL,
    "",
    m
      ? `Required reads: ${m.oldBytes} bytes before, ${m.newBytes} bytes after, change ${m.changeBytes > 0 ? "+" : ""}${m.changeBytes} bytes over ${p.measured} paired tasks.`
      : "Required reads: unavailable (no paired task with every read observed).",
    `Measured pairs: ${p.measured}. Unavailable pairs (an unpriced read): ${p.unavailable}. Unmatched tasks: ${p.unmatchedOld} old only, ${p.unmatchedNew} new only.`,
    "",
  ].join("\n");
}

function parse(argv) {
  const opts = { json: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if (FLAGS[argv[i]] && argv[i + 1]) opts[FLAGS[argv[i]]] = resolve(argv[++i]);
    else return undefined;
  }
  return Object.values(FLAGS).every((k) => opts[k]) ? opts : undefined;
}

function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (!Object.values(FLAGS).every((k) => existsSync(opts[k]) && statSync(opts[k]).isDirectory())) {
    process.stderr.write("read-paths: a skills or logs folder does not exist\n");
    return 2;
  }
  const report = readPaths(opts);
  process.stdout.write(opts.json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
