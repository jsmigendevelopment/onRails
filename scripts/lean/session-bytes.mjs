#!/usr/bin/env node
// #3056 slice 3 (M1, for #2482): the typical and largest skill reads per session. Each session file is priced on its
// own with reference-cost.mjs (referenceCost, used read-only): measured bytes = entry bytes + reference bytes it read.
// The report gives the median and maximum over measured sessions. An estimate of skill-file reads only: it is kept
// apart from startup context (context-size.mjs, installed-startup.mjs) and is not billed tokens.
// A session with any unresolved skill read (a path outside the kit inventory, a missing file, `..`) is not fully
// observed: it is counted apart as `unresolvedSessions` and kept out of the measured denominator. A session with no
// skill read at all is counted apart as `withoutSkillReads`, also outside the denominator. With no measured session
// the result is `unavailable` (median and maximum null), never zero.
// Read-only: it reads the logs where they lie and the skills folder, writes only to stdout, and uses no network.
//   node scripts/lean/session-bytes.mjs [--json] [--skills <dir>] <session log paths...>
// Input: a skills folder (<name>/SKILL.md, <name>/references/**; default this repo's .agents/skills) and session logs
// in any format usage.mjs reads. Each log file is one session; a folder is walked. No timed comparison: logs are read
// whole, so no day boundary applies.
// Output (text, or the same as JSON): status, sessions, measured, median and maximum bytes, then the sessions left out.
// Only counts appear: no log text, path or skill name.
//   Skill reads per session: measured. Sessions: 3. Measured: 3. Median: 300 bytes. Maximum: 1100 bytes.
//   Left out of the measured denominator: 0 with unresolved reads, 0 without skill reads.
// Exit 0: report printed (also when unavailable). Exit 2: bad arguments, a missing skills folder or a missing log path.
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { referenceCost } from "./reference-cost.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: session-bytes.mjs [--json] [--skills <dir>] <session log paths...>";
export const LABEL = "Skill reads per session: entry + reference bytes each session opened (reference-cost.mjs per file). Not startup context, not billed tokens.";

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Median of a non-empty numeric list; the mean of the two middle values for an even count. */
export function median(values) {
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** Median and maximum skill-read bytes over every session log under `paths`, priced from the skills folder `dir`. */
export function sessionBytes(paths, dir) {
  const files = paths.flatMap((p) => logFiles(resolve(p)));
  const measured = [];
  let unresolvedSessions = 0;
  let withoutSkillReads = 0;
  for (const file of files) {
    const t = referenceCost([file], dir).totals;
    if (t.unresolved > 0) unresolvedSessions += 1;
    else if (t.entryReads + t.referenceReads === 0) withoutSkillReads += 1;
    else measured.push(t.entryBytes + t.referenceBytes);
  }
  const ok = measured.length > 0;
  return {
    label: LABEL,
    status: ok ? "measured" : "unavailable",
    sessions: files.length,
    measured: measured.length,
    medianBytes: ok ? median(measured) : null,
    maxBytes: ok ? Math.max(...measured) : null,
    unresolvedSessions,
    withoutSkillReads,
  };
}

/** Plain-text report: counts only. */
export function format(r) {
  const bytes = (v) => (v === null ? "unavailable" : `${v} bytes`);
  return [
    LABEL,
    "",
    `Skill reads per session: ${r.status}. Sessions: ${r.sessions}. Measured: ${r.measured}. Median: ${bytes(r.medianBytes)}. Maximum: ${bytes(r.maxBytes)}.`,
    `Left out of the measured denominator: ${r.unresolvedSessions} with unresolved reads, ${r.withoutSkillReads} without skill reads.`,
    "",
  ].join("\n");
}

function parse(argv) {
  const opts = { json: false, skills: join(REPO, ".agents/skills"), paths: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if (argv[i] === "--skills" && argv[i + 1]) opts.skills = resolve(argv[++i]);
    else if (argv[i].startsWith("-")) return undefined;
    else opts.paths.push(argv[i]);
  }
  return opts.paths.length ? opts : undefined;
}

function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (!existsSync(opts.skills) || !statSync(opts.skills).isDirectory()) {
    process.stderr.write("session-bytes: the skills folder does not exist\n");
    return 2;
  }
  let report;
  try { report = sessionBytes(opts.paths, opts.skills); } catch (error) {
    process.stderr.write(`session-bytes: ${error.message}\n`);
    return 2;
  }
  process.stdout.write(opts.json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
