#!/usr/bin/env node
// #3096 slice 2 (M1): separates overview reads from detailed guide reads under .agents/docs. A guide's README.md is its
// overview; any file beneath its references/ folder is a detail read; any other guide file (templates, say) is "other".
// Each read is priced by the bytes of the file it opened, so the three depths keep their own byte costs and always
// reconcile: overview + detail + other = the guide's reads and bytes. Distinct detail files are counted per guide.
// The docs index (.agents/docs/README.md) is its own row, outside every guide. An estimate only: not startup context,
// not billed tokens.
// Calls come from usage.mjs's log reader; the inventory comes from docs-entry-cost.mjs (both unchanged). A path is
// priced only when it names a file in the supplied docs folder: any other path, a missing file or `..` counts as one
// unresolved read, never printed. One call that names the same file twice counts one read of it. Logs with no tool
// calls at all are unmeasured, not a zero: exit 3.
// Read-only: it reads the logs where they lie and the docs folder, writes only to stdout, and uses no network.
//   node scripts/lean/docs-depth.mjs [--json] [--docs <dir>] <log paths...>
//   e.g. node scripts/lean/docs-depth.mjs --json ~/codex-loops/retro-logs
// Output (--json): { label, files, calls, guides: { <guide>: { overview: { reads, bytes }, detail: { reads, bytes,
//   files }, other: { reads, bytes }, reads, bytes, unresolved } }, totals: (same shape), index: { reads, bytes } }.
//   Kit guide names and numbers only.
// Exit 0: report printed. Exit 2: bad arguments or a missing log path. Exit 3: no tool calls in the logs (unmeasured).
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callsInLine, skillNames } from "./usage.mjs";
import { docsFiles } from "./docs-entry-cost.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: docs-depth.mjs [--json] [--docs <dir>] <log paths...>";
const INDEX = "README.md";
const DOCS_FILE = /\.agents\/docs\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)/g;
export const DEPTHS = ["overview", "detail", "other"];
export const LABEL = "Read-weighted estimate by depth: overview (a guide's README) vs detail (its references/). Not startup context, not billed tokens.";

/** The depth of a guide file "<guide>/<rest>": overview, detail or other. */
export function depthOf(key) {
  const rest = key.split("/").slice(1).join("/");
  if (rest === "README.md") return "overview";
  if (rest.startsWith("references/")) return "detail";
  return "other";
}

const emptyRow = () => ({
  overview: { reads: 0, bytes: 0 },
  detail: { reads: 0, bytes: 0, files: 0 },
  other: { reads: 0, bytes: 0 },
  reads: 0,
  bytes: 0,
  unresolved: 0,
});

/** Every guide at zero, the index at zero. `detailSeen` (not printed) tracks distinct detail files per guide. */
export function emptyReport(guides) {
  return {
    guides: Object.fromEntries(guides.map((g) => [g, emptyRow()])),
    index: { reads: 0, bytes: 0 },
    detailSeen: new Map(guides.map((g) => [g, new Set()])),
  };
}

/** Adds the guide and index reads in one call to `report`, by depth; each distinct file in a call counts once. */
export function countCall(report, files, call) {
  const seen = new Set();
  for (const where of [call.file, call.command]) {
    if (!where) continue;
    for (const m of where.matchAll(DOCS_FILE)) {
      const key = m[1].replace(/[.]+$/, "");
      if (seen.has(key)) continue;
      seen.add(key);
      if (key === INDEX) {
        if (files.has(INDEX)) { report.index.reads += 1; report.index.bytes += files.get(INDEX); }
        continue;
      }
      const guide = key.split("/")[0];
      const row = report.guides[guide];
      if (!row) continue; // not a kit guide: nothing to price, and its name is never printed
      if (key.split("/").includes("..") || !files.has(key)) { row.unresolved += 1; continue; }
      const size = files.get(key);
      const depth = depthOf(key);
      row[depth].reads += 1;
      row[depth].bytes += size;
      row.reads += 1;
      row.bytes += size;
      if (depth === "detail") {
        const distinct = report.detailSeen.get(guide);
        distinct.add(key);
        row.detail.files = distinct.size;
      }
    }
  }
}

/** The sum of every guide row, same shape as a row. */
export function totalsOf(guides) {
  const t = emptyRow();
  for (const r of Object.values(guides)) {
    for (const d of DEPTHS) for (const k of Object.keys(t[d])) t[d][k] += r[d][k];
    t.reads += r.reads;
    t.bytes += r.bytes;
    t.unresolved += r.unresolved;
  }
  return t;
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Overview, detail and other read costs per guide and in total, across every log file under `paths`. */
export function docsDepth(paths, dir) {
  const guides = skillNames(dir);
  const files = docsFiles(dir, guides);
  const report = emptyReport(guides);
  let count = 0;
  let calls = 0;
  for (const file of paths.flatMap((p) => logFiles(resolve(p)))) {
    count += 1;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      for (const call of callsInLine(line)) {
        if (call.tool === "user") continue; // a prompt is not a read
        calls += 1;
        countCall(report, files, call);
      }
    }
  }
  return { label: LABEL, files: count, calls, guides: report.guides, totals: totalsOf(report.guides), index: report.index };
}

/** Plain-text report: kit guide names and numbers only. */
export function format(report) {
  const row = (name, r) =>
    `| ${name} | ${r.overview.reads} | ${r.overview.bytes} | ${r.detail.reads} | ${r.detail.bytes} | ${r.detail.files} | ${r.other.reads} | ${r.other.bytes} | ${r.reads} | ${r.bytes} | ${r.unresolved} |`;
  return [
    LABEL,
    `From ${report.files} log files, ${report.calls} tool calls.`,
    "",
    "| Guide | Overview reads | Overview bytes | Detail reads | Detail bytes | Detail files | Other reads | Other bytes | Reads | Bytes | Unresolved |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
    ...Object.entries(report.guides).map(([n, r]) => row(n, r)),
    row("Total", report.totals),
    "",
    `Docs index, outside every guide: ${report.index.reads} reads, ${report.index.bytes} bytes.`,
    "",
  ].join("\n");
}

function main(argv) {
  let json = false;
  let docsDir = join(REPO, ".agents/docs");
  let bad = false;
  const paths = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--docs" && argv[i + 1]) docsDir = argv[++i];
    else if (argv[i].startsWith("-")) bad = true;
    else paths.push(argv[i]);
  }
  if (bad || !paths.length) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  let report;
  try { report = docsDepth(paths, docsDir); } catch (error) {
    process.stderr.write(`docs-depth: ${error.message}\n`);
    return 2;
  }
  if (!report.calls) {
    process.stderr.write(`docs-depth: no tool calls in ${report.files} log files; unmeasured, not zero\n`);
    return 3;
  }
  process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
