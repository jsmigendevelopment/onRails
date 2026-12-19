#!/usr/bin/env node
// #3096 slice 4 (M1, for #2482): the net reading cost of retiring a skill into a reference guide under .agents/docs.
// A supplied mapping pairs each retired skill with its replacement guide. Two periods of observed reads (before and
// after the cut) are each priced against their OWN kit tree: before-period reads × the before tree's bytes, after-period
// reads × the after tree's bytes. net = after bytes − before bytes, and the after side always includes the reads that
// moved to the replacement guide, so the cut is never credited with eliminating them. Negative net = reading got cheaper.
// An estimate only: not startup context and not billed tokens.
// Skill sides are priced with reference-cost.mjs's kitFiles (SKILL.md and references/**), used read-only. A read of a
// mapped skill or guide file absent from its own period's tree (or with `..`) is `unresolved`: unpriced and counted apart.
// Reads of unmapped skills and guides are ignored. One call naming the same file twice counts one read.
// A pair (and the total) is `unavailable` (netBytes null) when a period has no session or neither period priced a read:
// missing observations stay unmeasured, never a zero cost.
// Read-only: it reads the logs where they lie, the mapping and two kit folders, writes only to stdout, no network.
//   node scripts/lean/docs-transition.mjs [--json] --mapping <map.json> --before <kit dir> --after <kit dir> \
//     --before-logs <path> [--before-logs <path>...] --after-logs <path> [--after-logs <path>...]
// Input: a kit dir is an .agents folder of one kit revision (e.g. a `git worktree add` of it), holding
// skills/<skill>/SKILL.md, skills/<skill>/references/** and docs/<guide>/**. The mapping is a JSON object
// { "<retired skill>": "<replacement guide>" }, one guide per skill; each name must exist in at least one tree.
// Logs are files or folders in any format usage.mjs reads; each log file is one session of that period.
// Output (text, or the same as JSON): per pair, both periods' entry and guide reads with bytes, then net bytes; then the
// total. Only kit skill and guide names and counts appear: no log text, path or project identity.
//   | Skill | Guide | Status | Before entry reads | Before guide reads | Before bytes | After entry reads | After guide reads | After bytes | Net bytes | Unresolved |
//   | alpha | alpha-guide | measured | 2 | 0 | 2000 | 0 | 2 | 1200 | -800 | 0 |
//   Net reading cost: -800 bytes (after 1200 − before 2000), counting 2 replacement guide reads. Unresolved: 0.
// Exit 0: report printed (also when unavailable). Exit 2: bad arguments, a bad mapping, a missing kit or log path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { kitFiles } from "./reference-cost.mjs";
import { callsInLine, skillNames } from "./usage.mjs";

const USAGE = "usage: docs-transition.mjs [--json] --mapping <map.json> --before <kit dir> --after <kit dir> --before-logs <path>... --after-logs <path>...";
const NAME = /^[A-Za-z0-9_-]+$/;
// usage.mjs's skill file pattern, and the same shape for a guide under .agents/docs.
const SKILL_FILE = /(?:^|[\s"'=/])skills\/([A-Za-z0-9_-]+)\/(SKILL\.md|references\/[A-Za-z0-9_./-]+)/g;
const DOC_FILE = /\.agents\/docs\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_./-]+)/g;
const SIDE = ["entryReads", "entryBytes", "guideReads", "guideBytes", "unresolved"];
export const LABEL = "Transition estimate: each period's observed reads × its own tree's bytes; replacement guide reads count against the cut. Not startup context, not billed tokens.";

/** Every file under each guide folder: "<guide>/<file>" → UTF-8 byte size. */
export function guideFiles(dir, guides) {
  const files = new Map();
  const walk = (guide, rel) => {
    for (const n of readdirSync(join(dir, guide, rel)).sort()) {
      const sub = rel ? `${rel}/${n}` : n;
      if (statSync(join(dir, guide, sub)).isDirectory()) walk(guide, sub);
      else files.set(`${guide}/${sub}`, statSync(join(dir, guide, sub)).size);
    }
  };
  for (const g of guides) if (existsSync(join(dir, g)) && statSync(join(dir, g)).isDirectory()) walk(g, "");
  return files;
}

/** Reads the mapping file: a one-to-one { skill: guide } object of plain kit names. Throws on anything else. */
export function readMapping(path) {
  if (!existsSync(path)) throw new Error("the mapping file does not exist");
  let map;
  try { map = JSON.parse(readFileSync(path, "utf8")); } catch { throw new Error("the mapping is not JSON"); }
  if (!map || typeof map !== "object" || Array.isArray(map)) throw new Error("the mapping must be an object of skill → guide");
  const pairs = Object.entries(map);
  if (!pairs.length) throw new Error("the mapping is empty");
  if (!pairs.every(([s, g]) => NAME.test(s) && typeof g === "string" && NAME.test(g))) throw new Error("the mapping must pair plain skill and guide names");
  if (new Set(pairs.map(([, g]) => g)).size !== pairs.length) throw new Error("each guide may replace one skill only");
  return Object.fromEntries(pairs.sort(([a], [b]) => a.localeCompare(b)));
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

const zero = () => Object.fromEntries(SIDE.map((k) => [k, 0]));

/** One kit tree's prices for the mapped skills and guides. */
function tree(kit, mapping) {
  const skills = Object.keys(mapping);
  return { skills: kitFiles(join(kit, "skills"), skills), guides: guideFiles(join(kit, "docs"), Object.values(mapping)) };
}

/** Prices one period's logs against its own tree; returns { sessions, rows: { skill: side } }. */
function period(paths, prices, mapping) {
  const owner = Object.fromEntries(Object.entries(mapping).map(([s, g]) => [g, s]));
  const rows = Object.fromEntries(Object.keys(mapping).map((s) => [s, zero()]));
  let sessions = 0;
  for (const file of paths.flatMap((p) => logFiles(resolve(p)))) {
    sessions += 1;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      for (const call of callsInLine(line)) {
        const seen = new Set();
        for (const where of [call.file, call.command]) {
          if (!where) continue;
          for (const [kind, re, files] of [["entry", SKILL_FILE, prices.skills], ["guide", DOC_FILE, prices.guides]]) {
            for (const m of where.matchAll(re)) {
              const skill = kind === "entry" ? (m[1] in mapping ? m[1] : undefined) : owner[m[1]];
              if (!skill) continue; // not a mapped skill or guide
              const key = `${m[1]}/${m[2].replace(/[.]+$/, "")}`;
              if (seen.has(`${kind}:${key}`)) continue;
              seen.add(`${kind}:${key}`);
              const row = rows[skill];
              if (key.split("/").includes("..") || !files.has(key)) row.unresolved += 1;
              else { row[`${kind}Reads`] += 1; row[`${kind}Bytes`] += files.get(key); }
            }
          }
        }
      }
    }
  }
  return { sessions, rows };
}

/** A pair or total row from both periods' sides; unavailable when a period had no session or nothing was priced. */
function row(guide, before, after, sessions) {
  const priced = before.entryReads + before.guideReads + after.entryReads + after.guideReads;
  const measured = sessions.before > 0 && sessions.after > 0 && priced > 0;
  const beforeBytes = before.entryBytes + before.guideBytes;
  const afterBytes = after.entryBytes + after.guideBytes;
  return { ...(guide ? { guide } : {}), status: measured ? "measured" : "unavailable", before, after, beforeBytes, afterBytes,
    netBytes: measured ? afterBytes - beforeBytes : null, replacementReads: after.guideReads, unresolved: before.unresolved + after.unresolved };
}

/** The transition report: each mapped pair priced per period against its own tree, then the total. */
export function docsTransition({ mapping, beforeKit, afterKit, beforeLogs, afterLogs }) {
  const b = period(beforeLogs, tree(beforeKit, mapping), mapping);
  const a = period(afterLogs, tree(afterKit, mapping), mapping);
  const sessions = { before: b.sessions, after: a.sessions };
  const pairs = Object.fromEntries(Object.entries(mapping).map(([s, g]) => [s, row(g, b.rows[s], a.rows[s], sessions)]));
  const sum = (side) => Object.fromEntries(SIDE.map((k) => [k, Object.values(pairs).reduce((t, r) => t + r[side][k], 0)]));
  return { label: LABEL, sessions, pairs, total: row(undefined, sum("before"), sum("after"), sessions) };
}

/** Plain-text report: kit skill and guide names and numbers only. */
export function format(report) {
  const t = report.total;
  const cell = (v) => (v === null ? "unavailable" : v);
  const line = (name, guide, r) => `| ${name} | ${guide} | ${r.status} | ${r.before.entryReads} | ${r.before.guideReads} | ${r.beforeBytes} | ${r.after.entryReads} | ${r.after.guideReads} | ${r.afterBytes} | ${cell(r.netBytes)} | ${r.unresolved} |`;
  return [
    LABEL,
    `From ${report.sessions.before} before-period and ${report.sessions.after} after-period sessions. Sizes are UTF-8 bytes. Negative net bytes mean reading got cheaper.`,
    "",
    "| Skill | Guide | Status | Before entry reads | Before guide reads | Before bytes | After entry reads | After guide reads | After bytes | Net bytes | Unresolved |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
    ...Object.entries(report.pairs).map(([s, r]) => line(s, r.guide, r)),
    line("Total", "—", t),
    "",
    t.status === "measured"
      ? `Net reading cost: ${t.netBytes} bytes (after ${t.afterBytes} − before ${t.beforeBytes}), counting ${t.replacementReads} replacement guide reads. Unresolved: ${t.unresolved}.`
      : `Net reading cost: unavailable (a period has no session or no mapped read was priced). Unresolved: ${t.unresolved}.`,
    "",
  ].join("\n");
}

function parse(argv) {
  const o = { json: false, mapping: undefined, before: undefined, after: undefined, beforeLogs: [], afterLogs: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === "--json") o.json = true;
    else if (["--mapping", "--before", "--after"].includes(flag) && value && !value.startsWith("-")) o[flag.slice(2)] = resolve(argv[++i]);
    else if (flag === "--before-logs" && value && !value.startsWith("-")) o.beforeLogs.push(argv[++i]);
    else if (flag === "--after-logs" && value && !value.startsWith("-")) o.afterLogs.push(argv[++i]);
    else return undefined;
  }
  return o.mapping && o.before && o.after && o.beforeLogs.length && o.afterLogs.length ? o : undefined;
}

function main(argv) {
  const o = parse(argv);
  if (!o) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (![o.before, o.after].every((d) => existsSync(d) && statSync(d).isDirectory())) {
    process.stderr.write("docs-transition: a kit folder does not exist\n");
    return 2;
  }
  let report;
  try {
    const mapping = readMapping(o.mapping);
    const has = (kind, name) => [o.before, o.after].some((k) => (kind === "skills" ? skillNames(join(k, "skills")) : skillNames(join(k, "docs"))).includes(name));
    if (!Object.entries(mapping).every(([s, g]) => has("skills", s) && has("docs", g))) throw new Error("a mapping names a skill or guide in neither tree");
    report = docsTransition({ mapping, beforeKit: o.before, afterKit: o.after, beforeLogs: o.beforeLogs, afterLogs: o.afterLogs });
  } catch (error) {
    process.stderr.write(`docs-transition: ${error.message}\n`);
    return 2;
  }
  process.stdout.write(o.json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
