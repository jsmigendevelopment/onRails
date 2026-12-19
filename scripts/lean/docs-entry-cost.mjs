#!/usr/bin/env node
// #3096 slice 1 (M1): prices direct reads of the indexed guides under .agents/docs. M1 moved guides such as a11y and
// seo out of skills (#1793), so a read of one costs that guide file's bytes, not a SKILL.md. Each read is priced by the
// file it opened; two reads of the same file count twice. Skill-file reads are counted beside the guides, never in
// their total, and a read of the docs index (.agents/docs/README.md) is counted on its own row.
// An estimate only: not startup context, not billed tokens.
// Calls come from usage.mjs's log reader. A path is priced only when it names a file in the supplied docs folder:
// any other path, a missing file or `..` counts as one unresolved read, never printed. One call that names the same
// file twice counts one read of it. Logs with no tool calls at all are unmeasured, not a zero: exit 3.
// Read-only: it reads the logs where they lie and the docs folder, writes only to stdout, and uses no network.
//   node scripts/lean/docs-entry-cost.mjs [--json] [--docs <dir>] <log paths...>
//   e.g. node scripts/lean/docs-entry-cost.mjs --json ~/codex-loops/retro-logs
// Output (--json): { label, files, calls, guides: { <guide>: { reads, bytes, unresolved } },
//   totals: { reads, bytes, unresolved }, index: { reads, bytes }, skillReads }. Kit guide names and numbers only.
// Exit 0: report printed. Exit 2: bad arguments or a missing log path. Exit 3: no tool calls in the logs (unmeasured).
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callsInLine, skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: docs-entry-cost.mjs [--json] [--docs <dir>] <log paths...>";
const INDEX = "README.md";
const DOCS_FILE = /\.agents\/docs\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)/g;
const SKILL_FILE = /(?:^|[\s"'=/])skills\/[A-Za-z0-9_-]+\/(?:SKILL\.md|references\/[A-Za-z0-9_./-]+)/g;
const KEYS = ["reads", "bytes", "unresolved"];
export const LABEL = "Read-weighted estimate: each guide read × the bytes of the file it opened. Not startup context, not billed tokens.";

/** The docs inventory: "<guide>/<file>" → UTF-8 byte size for every file under each guide, plus the index. */
export function docsFiles(dir, guides) {
  const files = new Map();
  const walk = (rel) => {
    for (const n of readdirSync(join(dir, rel)).sort()) {
      const sub = `${rel}/${n}`;
      if (statSync(join(dir, sub)).isDirectory()) walk(sub);
      else files.set(sub, statSync(join(dir, sub)).size);
    }
  };
  for (const guide of guides) walk(guide);
  if (existsSync(join(dir, INDEX))) files.set(INDEX, statSync(join(dir, INDEX)).size);
  return files;
}

/** Every guide at zero, the index at zero and no skill reads. */
export function emptyReport(guides) {
  return {
    guides: Object.fromEntries(guides.map((g) => [g, Object.fromEntries(KEYS.map((k) => [k, 0]))])),
    index: { reads: 0, bytes: 0 },
    skillReads: 0,
  };
}

/** Adds the guide, index and skill reads in one call to `report`; each distinct file in a call counts once. */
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
      const row = report.guides[key.split("/")[0]];
      if (!row) continue; // not a kit guide: nothing to price, and its name is never printed
      if (key.split("/").includes("..") || !files.has(key)) row.unresolved += 1;
      else { row.reads += 1; row.bytes += files.get(key); }
    }
    for (const m of where.matchAll(SKILL_FILE)) {
      if (seen.has(m[0].trim())) continue;
      seen.add(m[0].trim());
      report.skillReads += 1;
    }
  }
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Guide read costs and totals across every log file under `paths`, priced from the docs folder `dir`. */
export function docsEntryCost(paths, dir) {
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
  const totals = Object.fromEntries(KEYS.map((k) => [k, Object.values(report.guides).reduce((t, r) => t + r[k], 0)]));
  return { label: LABEL, files: count, calls, guides: report.guides, totals, index: report.index, skillReads: report.skillReads };
}

/** Plain-text report: kit guide names and numbers only. */
export function format(report) {
  const row = (name, r) => `| ${name} | ${r.reads} | ${r.bytes} | ${r.unresolved} |`;
  return [
    LABEL,
    `From ${report.files} log files, ${report.calls} tool calls.`,
    "",
    "| Guide | Reads | Bytes | Unresolved |",
    "|---|---|---|---|",
    ...Object.entries(report.guides).map(([n, r]) => row(n, r)),
    row("Total", report.totals),
    "",
    `Docs index: ${report.index.reads} reads, ${report.index.bytes} bytes. Skill-file reads, outside the guide total: ${report.skillReads}.`,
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
  try { report = docsEntryCost(paths, docsDir); } catch (error) {
    process.stderr.write(`docs-entry-cost: ${error.message}\n`);
    return 2;
  }
  if (!report.calls) {
    process.stderr.write(`docs-entry-cost: no tool calls in ${report.files} log files; unmeasured, not zero\n`);
    return 3;
  }
  process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
