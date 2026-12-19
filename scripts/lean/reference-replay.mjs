#!/usr/bin/env node
// #3056 slice 1 (M1, for #2482): replays the same observed skill-reference reads against two kit trees, so moving or
// shortening references can be priced on real runs: saved = Σ reads × (reference bytes before − reference bytes after).
// Each side is priced with reference-cost.mjs (kitFiles, countCall), used read-only. Entry (SKILL.md) reads are left
// to entry-replay.mjs and never priced here. An estimate only: not startup context and not billed tokens.
// A reference present in one tree but not the other is unpriced on BOTH sides and counted apart as `missingReads`; a
// path in neither tree (or with `..`) counts as `unresolved`. Neither enters the measured denominator (referenceReads).
// With no reference read priced on both sides the result is `unavailable` (savedBytes null), never a zero saving.
// Read-only: it reads the logs where they lie and two skills folders, writes only to stdout, and uses no network.
//   node scripts/lean/reference-replay.mjs [--json] --before <skills dir> --after <skills dir> <session log paths...>
// Input: two skills folders, one per kit revision (e.g. `git worktree add` of each revision, then its .agents/skills),
// each holding <skill>/SKILL.md and <skill>/references/**, and session logs in any format usage.mjs reads. Each log
// file is one session. No timed comparison: logs are replayed whole, so no day boundary applies.
// Output (text, or the same as JSON): per skill, status, reference reads priced on both sides, before and after bytes,
// saved bytes, missing and unresolved reads; then the total. Only kit skill names and counts appear: no log text or path.
//   | Skill | Status | Reference reads | Before bytes | After bytes | Saved bytes | Missing on a side | Unresolved |
//   | alpha | measured | 2 | 800 | 500 | 300 | 0 | 0 |
//   Measured saving: 300 bytes from 2 reference reads priced on both sides. Missing on a side: 0. Unresolved: 0.
// Exit 0: report printed (also when unavailable). Exit 2: bad arguments, a missing skills folder or a missing log path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { countCall, emptyCosts, kitFiles } from "./reference-cost.mjs";
import { callsInLine, skillNames } from "./usage.mjs";

const USAGE = "usage: reference-replay.mjs [--json] --before <skills dir> --after <skills dir> <session log paths...>";
const ENTRY = "/SKILL.md";
export const LABEL = "Reference replay estimate: the same observed reference reads × each tree's reference bytes. Entry reads excluded. Not startup context, not billed tokens.";

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** A row from priced-on-both-sides reads; unavailable when none was priced. */
function row(referenceReads, beforeBytes, afterBytes, missingReads, unresolved) {
  const measured = referenceReads > 0;
  return { status: measured ? "measured" : "unavailable", referenceReads, beforeBytes, afterBytes, savedBytes: measured ? beforeBytes - afterBytes : null, missingReads, unresolved };
}

/** Per-skill rows and the total for every session log under `paths`, priced against two skills folders. */
export function referenceReplay(paths, beforeDir, afterDir) {
  const names = [...new Set([...skillNames(beforeDir), ...skillNames(afterDir)])].sort();
  const before = kitFiles(beforeDir, names);
  const after = kitFiles(afterDir, names);
  // Entries go into every inventory, so an entry read is never counted as missing or unresolved here.
  const entries = [...before.keys(), ...after.keys()].filter((k) => k.endsWith(ENTRY)).map((k) => [k, 0]);
  const shared = [...before.keys()].filter((k) => !k.endsWith(ENTRY) && after.has(k));
  const priceBefore = new Map([...entries, ...shared.map((k) => [k, before.get(k)])]);
  const priceAfter = new Map([...entries, ...shared.map((k) => [k, after.get(k)])]);
  const either = new Map([...entries, ...before, ...after].map(([k]) => [k, 0]));
  const b = emptyCosts(names);
  const a = emptyCosts(names);
  const u = emptyCosts(names);
  let sessions = 0;
  for (const file of paths.flatMap((p) => logFiles(resolve(p)))) {
    sessions += 1;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      for (const call of callsInLine(line)) {
        countCall(b, priceBefore, call);
        countCall(a, priceAfter, call);
        countCall(u, either, call);
      }
    }
  }
  const skills = Object.fromEntries(names.map((n) =>
    [n, row(b[n].referenceReads, b[n].referenceBytes, a[n].referenceBytes, b[n].unresolved - u[n].unresolved, u[n].unresolved)]));
  const sum = (k) => Object.values(skills).reduce((t, r) => t + r[k], 0);
  const total = row(sum("referenceReads"), sum("beforeBytes"), sum("afterBytes"), sum("missingReads"), sum("unresolved"));
  return { label: LABEL, sessions, skills, total };
}

/** Plain-text report: kit skill names and numbers only. */
export function format(report) {
  const t = report.total;
  const cell = (v) => (v === null ? "unavailable" : v);
  const line = (name, r) => `| ${name} | ${r.status} | ${r.referenceReads} | ${r.beforeBytes} | ${r.afterBytes} | ${cell(r.savedBytes)} | ${r.missingReads} | ${r.unresolved} |`;
  const tail = `Missing on a side: ${t.missingReads}. Unresolved: ${t.unresolved}.`;
  return [
    LABEL,
    `From ${report.sessions} sessions. Sizes are UTF-8 bytes. Negative saved bytes mean the references grew.`,
    "",
    "| Skill | Status | Reference reads | Before bytes | After bytes | Saved bytes | Missing on a side | Unresolved |",
    "|---|---|---|---|---|---|---|---|",
    ...Object.entries(report.skills).map(([n, r]) => line(n, r)),
    "",
    t.status === "measured"
      ? `Measured saving: ${t.savedBytes} bytes from ${t.referenceReads} reference reads priced on both sides. ${tail}`
      : `Measured saving: unavailable (0 reference reads priced on both sides). ${tail}`,
    "",
  ].join("\n");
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
    process.stderr.write("reference-replay: a skills folder does not exist\n");
    return 2;
  }
  let report;
  try { report = referenceReplay(opts.paths, opts.before, opts.after); } catch (error) {
    process.stderr.write(`reference-replay: ${error.message}\n`);
    return 2;
  }
  process.stdout.write(opts.json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
