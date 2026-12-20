#!/usr/bin/env node
// #3096 slice 3 (M1, for #2482): replays observed guide reads on an old and a new kit tree. Each read of a file under
// .agents/docs is priced twice: once at the old tree's bytes and once at the new tree's. A file present in both trees
// is paired: saved bytes = old bytes − new bytes, summed over its reads (a 900 → 600 byte guide opened twice saves 600).
// A file present in only one tree has no counterpart to compare with, so it is reported apart (old-only or new-only)
// and never enters the paired estimate. A guide folder absent from one tree is marked by its `trees` field.
// An estimate only: not startup context, not billed tokens.
// Calls come from usage.mjs's log reader; trees are priced with docs-entry-cost.mjs's docsFiles, both used read-only.
// A read of a guide file in neither tree, or with `..`, is unresolved: unpriced and counted apart. Reads of the docs
// index (.agents/docs/README.md) are counted, not priced. One call that names the same file twice counts one read.
// Missing observations stay unmeasured: logs with no tool calls exit 3, and the paired estimate is `unavailable`
// (savedBytes null) when no read hit a file in both trees, never a zero saving.
// Read-only: it reads the logs where they lie and the two docs folders, writes only to stdout, and uses no network.
//   node scripts/lean/docs-replay.mjs [--json] --old <docs dir> --new <docs dir> <log paths...>
//   e.g. node scripts/lean/docs-replay.mjs --json --old /tmp/kit-v0.7/.agents/docs --new .agents/docs ~/codex-loops/retro-logs
// A docs dir is the .agents/docs folder of one kit revision (e.g. a `git worktree add` of it).
// Output (text, or the same as JSON): per guide, its trees, paired reads with old, new and saved bytes, old-only and
// new-only reads with bytes, and unresolved reads; then the paired total and the unpaired totals. Kit guide names and
// numbers only: no log text, path or project identity.
//   | Guide | Trees | Paired reads | Old bytes | New bytes | Saved bytes | Old-only reads | Old-only bytes | New-only reads | New-only bytes | Unresolved |
//   | alpha | both | 2 | 1800 | 1200 | 600 | 0 | 0 | 0 | 0 | 0 |
//   Paired estimate: saves 600 bytes (old 1800 − new 1200) over 2 reads of files in both trees.
// Exit 0: report printed (also when the paired estimate is unavailable). Exit 2: bad arguments, a missing docs folder
// or log path. Exit 3: no tool calls in the logs (unmeasured).
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { docsFiles } from "./docs-entry-cost.mjs";
import { callsInLine, skillNames } from "./usage.mjs";

const USAGE = "usage: docs-replay.mjs [--json] --old <docs dir> --new <docs dir> <log paths...>";
const INDEX = "README.md";
// docs-entry-cost.mjs's guide file pattern.
const DOCS_FILE = /\.agents\/docs\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)/g;
export const LABEL = "Replay estimate: each observed guide read × its file's bytes in the old and in the new tree. Not startup context, not billed tokens.";

const pairedZero = () => ({ reads: 0, oldBytes: 0, newBytes: 0, savedBytes: null });
const sideZero = () => ({ reads: 0, bytes: 0 });

/** One tree's guide names and "<guide>/<file>" → byte sizes. */
function tree(dir) {
  const guides = skillNames(dir);
  return { guides: new Set(guides), files: docsFiles(dir, guides) };
}

/** Adds one call's guide reads to `rows`; each distinct file in a call counts once. Returns the index reads seen. */
function countCall(rows, oldTree, newTree, call) {
  const seen = new Set();
  let index = 0;
  for (const where of [call.file, call.command]) {
    if (!where) continue;
    for (const m of where.matchAll(DOCS_FILE)) {
      const key = m[1].replace(/[.]+$/, "");
      if (seen.has(key)) continue;
      seen.add(key);
      if (key === INDEX) { index += 1; continue; }
      const row = rows[key.split("/")[0]];
      if (!row) continue; // not a guide of either tree: nothing to price, and its name is never printed
      const inOld = !key.split("/").includes("..") && oldTree.files.has(key);
      const inNew = !key.split("/").includes("..") && newTree.files.has(key);
      if (inOld && inNew) { row.paired.reads += 1; row.paired.oldBytes += oldTree.files.get(key); row.paired.newBytes += newTree.files.get(key); }
      else if (inOld) { row.oldOnly.reads += 1; row.oldOnly.bytes += oldTree.files.get(key); }
      else if (inNew) { row.newOnly.reads += 1; row.newOnly.bytes += newTree.files.get(key); }
      else row.unresolved += 1;
    }
  }
  return index;
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Saved bytes only when a read was paired: no paired read is unavailable, not a zero saving. */
function settle(paired) {
  return { ...paired, status: paired.reads ? "measured" : "unavailable", savedBytes: paired.reads ? paired.oldBytes - paired.newBytes : null };
}

/** The replay report for every log file under `paths`, priced against the old and new docs folders. */
export function docsReplay(paths, oldDir, newDir) {
  const oldTree = tree(oldDir);
  const newTree = tree(newDir);
  const names = [...new Set([...oldTree.guides, ...newTree.guides])].sort();
  const trees = (g) => (oldTree.guides.has(g) && newTree.guides.has(g) ? "both" : oldTree.guides.has(g) ? "old only" : "new only");
  const rows = Object.fromEntries(names.map((g) => [g, { trees: trees(g), paired: pairedZero(), oldOnly: sideZero(), newOnly: sideZero(), unresolved: 0 }]));
  let files = 0;
  let calls = 0;
  let indexReads = 0;
  for (const file of paths.flatMap((p) => logFiles(resolve(p)))) {
    files += 1;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      for (const call of callsInLine(line)) {
        if (call.tool === "user") continue; // a prompt is not a read
        calls += 1;
        indexReads += countCall(rows, oldTree, newTree, call);
      }
    }
  }
  for (const r of Object.values(rows)) r.paired = settle(r.paired);
  const all = Object.values(rows);
  const add = (pick, keys) => Object.fromEntries(keys.map((k) => [k, all.reduce((t, r) => t + pick(r)[k], 0)]));
  return {
    label: LABEL, files, calls, guides: rows,
    paired: settle({ ...add((r) => r.paired, ["reads", "oldBytes", "newBytes"]), savedBytes: null }),
    unpaired: { oldOnly: add((r) => r.oldOnly, ["reads", "bytes"]), newOnly: add((r) => r.newOnly, ["reads", "bytes"]) },
    unresolved: all.reduce((t, r) => t + r.unresolved, 0),
    indexReads,
  };
}

/** Plain-text report: kit guide names and numbers only. */
export function format(report) {
  const cell = (v) => (v === null ? "unavailable" : v);
  const line = (name, r) => `| ${name} | ${r.trees} | ${r.paired.reads} | ${r.paired.oldBytes} | ${r.paired.newBytes} | ${cell(r.paired.savedBytes)} | ${r.oldOnly.reads} | ${r.oldOnly.bytes} | ${r.newOnly.reads} | ${r.newOnly.bytes} | ${r.unresolved} |`;
  const p = report.paired;
  const u = report.unpaired;
  return [
    LABEL,
    `From ${report.files} log files, ${report.calls} tool calls. Sizes are UTF-8 bytes. Positive saved bytes mean the new tree is cheaper to read.`,
    "",
    "| Guide | Trees | Paired reads | Old bytes | New bytes | Saved bytes | Old-only reads | Old-only bytes | New-only reads | New-only bytes | Unresolved |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
    ...Object.entries(report.guides).map(([g, r]) => line(g, r)),
    line("Total", { trees: "—", paired: p, oldOnly: u.oldOnly, newOnly: u.newOnly, unresolved: report.unresolved }),
    "",
    p.status === "measured"
      ? `Paired estimate: saves ${p.savedBytes} bytes (old ${p.oldBytes} − new ${p.newBytes}) over ${p.reads} reads of files in both trees.`
      : "Paired estimate: unavailable (no observed read of a file in both trees).",
    `Reported apart, outside the paired estimate: ${u.oldOnly.reads} old-only reads (${u.oldOnly.bytes} bytes), ${u.newOnly.reads} new-only reads (${u.newOnly.bytes} bytes), ${report.unresolved} unresolved. Docs index reads: ${report.indexReads}.`,
    "",
  ].join("\n");
}

function main(argv) {
  const o = { json: false, old: undefined, new: undefined, paths: [] };
  let bad = false;
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i + 1];
    if (argv[i] === "--json") o.json = true;
    else if ((argv[i] === "--old" || argv[i] === "--new") && value && !value.startsWith("-")) o[argv[i].slice(2)] = resolve(argv[++i]);
    else if (argv[i].startsWith("-")) bad = true;
    else o.paths.push(argv[i]);
  }
  if (bad || !o.old || !o.new || !o.paths.length) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (![o.old, o.new].every((d) => existsSync(d) && statSync(d).isDirectory())) {
    process.stderr.write("docs-replay: a docs folder does not exist\n");
    return 2;
  }
  let report;
  try { report = docsReplay(o.paths, o.old, o.new); } catch (error) {
    process.stderr.write(`docs-replay: ${error.message}\n`);
    return 2;
  }
  if (!report.calls) {
    process.stderr.write(`docs-replay: no tool calls in ${report.files} log files; unmeasured, not zero\n`);
    return 3;
  }
  process.stdout.write(o.json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
