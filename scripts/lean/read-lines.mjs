#!/usr/bin/env node
// #3095 slice 1 (M1, docs/lean-core.md): prices bounded file reads by the lines they actually select. reference-cost.mjs
// prices every Read of a kit file at the whole file's size; a Read call with `offset`/`limit` only returns part of it.
// This counts the selected lines with their own line endings (\n or \r\n; a last line without one adds none), next to
// the whole-file size of the same reads as the control. An estimate only: not startup context, not billed tokens.
// Read semantics (Claude Code's Read tool): `offset` is the 1-based first line (absent or 0 = line 1), `limit` the
// number of lines (absent = to the end). A read with neither is a full read and selects the whole file.
// Only structured Read tool calls (Claude Code JSONL tool_use) are priced; shell reads are other slices' job.
// A path is priced only when it names a file in the supplied kit inventory (reference-cost.mjs's kitFiles): a missing
// file or `..` counts one unresolved read; an offset or limit that is not a whole number ≥ 0 (limit ≥ 1) counts one
// unpriced read. Neither adds bytes. No priced read = status "unavailable", never a zero that looks measured.
// Output holds kit skill names and aggregates only: no path, file name, log text or project identity.
// Read-only: it reads the logs where they lie and the skills folder, writes only to stdout, and uses no network.
//   node scripts/lean/read-lines.mjs [--json] [--skills <dir>] <log paths...>
//   e.g. node scripts/lean/read-lines.mjs --json --skills .agents/skills ~/.claude/projects/<project>/
// Output (--json): { label, files, status: "measured"|"unavailable",
//   skills: { <skill>: { reads, boundedReads, selectedLines, selectedBytes, fullBytes, savedBytes, unresolved, unpriced } },
//   totals: { ...the same keys summed } }. Bytes are UTF-8. fullBytes = each priced read × its file's size (the control);
//   savedBytes = fullBytes − selectedBytes. Skills with no reads are left out.
// Exit 0: report printed (also when unavailable). Exit 2: bad arguments or a missing log path or skills folder.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { skillNames } from "./usage.mjs";
import { kitFiles } from "./reference-cost.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: read-lines.mjs [--json] [--skills <dir>] <log paths...>";
// reference-cost.mjs's SKILL_FILE, anchored to the end: one Read names one file.
const SKILL_FILE = /(?:^|[\s"'=/])skills\/([A-Za-z0-9_-]+)\/(SKILL\.md|references\/[A-Za-z0-9_./-]+)$/;
const KEYS = ["reads", "boundedReads", "selectedLines", "selectedBytes", "fullBytes", "savedBytes", "unresolved", "unpriced"];
export const LABEL = "Line-selected estimate: each Read × the UTF-8 bytes of the lines it selected, beside the whole-file bytes. Not startup context, not billed tokens.";

/** A file's lines, each with its own line ending. */
export function splitLines(text) {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/** { lines, bytes } selected by one Read of `text`, or undefined when offset/limit is not a valid whole number. */
export function selection(text, offset, limit) {
  const whole = (v, min) => v === undefined || v === null || (Number.isInteger(v) && v >= min);
  if (!whole(offset, 0) || !whole(limit, 1)) return undefined;
  const start = Math.max(1, offset ?? 1) - 1;
  const picked = splitLines(text).slice(start, limit == null ? undefined : start + limit);
  return { lines: picked.length, bytes: picked.reduce((t, l) => t + Buffer.byteLength(l, "utf8"), 0) };
}

/** Every structured Read call in one JSONL log line, as { file, offset, limit }. */
export function readsInLine(line) {
  let obj;
  try { obj = JSON.parse(line); } catch { return []; }
  const content = obj?.message?.content;
  if (!Array.isArray(content)) return [];
  return content
    .filter((p) => p?.type === "tool_use" && p.name === "Read" && p.input && typeof p.input.file_path === "string")
    .map((p) => ({ file: p.input.file_path, offset: p.input.offset, limit: p.input.limit }));
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Per-skill line-selected read costs across every log file under `paths`, priced from the skills folder `dir`. */
export function readLines(paths, dir) {
  const names = skillNames(dir);
  const files = kitFiles(dir, names);
  const texts = new Map();
  const text = (key) => {
    if (!texts.has(key)) texts.set(key, readFileSync(join(dir, key), "utf8"));
    return texts.get(key);
  };
  const skills = {};
  const row = (skill) => (skills[skill] ??= Object.fromEntries(KEYS.map((k) => [k, 0])));
  let count = 0;
  for (const file of paths.flatMap((p) => logFiles(resolve(p)))) {
    count += 1;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      for (const read of readsInLine(line)) {
        const m = SKILL_FILE.exec(read.file);
        if (!m || !names.includes(m[1])) continue; // not a kit skill file: nothing to price
        const r = row(m[1]);
        const key = `${m[1]}/${m[2]}`;
        if (!files.has(key) || m[2].split("/").includes("..")) { r.unresolved += 1; continue; }
        const sel = selection(text(key), read.offset, read.limit);
        if (!sel) { r.unpriced += 1; continue; }
        r.reads += 1;
        if (read.offset != null || read.limit != null) r.boundedReads += 1;
        r.selectedLines += sel.lines;
        r.selectedBytes += sel.bytes;
        r.fullBytes += files.get(key);
      }
    }
  }
  for (const r of Object.values(skills)) r.savedBytes = r.fullBytes - r.selectedBytes;
  const sorted = Object.fromEntries(Object.keys(skills).sort().map((k) => [k, skills[k]]));
  const totals = Object.fromEntries(KEYS.map((k) => [k, Object.values(skills).reduce((t, r) => t + r[k], 0)]));
  return { label: LABEL, files: count, status: totals.reads ? "measured" : "unavailable", skills: sorted, totals };
}

/** Plain-text report: kit skill names and numbers only. */
export function format(report) {
  const t = report.totals;
  const row = (name, r) => `| ${name} | ${r.reads} | ${r.boundedReads} | ${r.selectedLines} | ${r.selectedBytes} | ${r.fullBytes} | ${r.savedBytes} | ${r.unresolved} | ${r.unpriced} |`;
  const lines = [LABEL, `From ${report.files} log files.`, ""];
  if (report.status !== "measured") {
    lines.push(`Selected bytes: unavailable (no priced Read of a kit file). Unresolved reads: ${t.unresolved}. Unpriced reads: ${t.unpriced}.`, "");
    return lines.join("\n");
  }
  lines.push(
    `Selected: ${t.selectedBytes} bytes in ${t.selectedLines} lines over ${t.reads} reads (${t.boundedReads} bounded). Whole files: ${t.fullBytes} bytes. Not read: ${t.savedBytes} bytes.`,
    "",
    "| Skill | Reads | Bounded | Lines | Selected B | Whole-file B | Not read B | Unresolved | Unpriced |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...Object.entries(report.skills).map(([n, r]) => row(n, r)),
    row("total", t),
    "",
  );
  return lines.join("\n");
}

function parse(argv) {
  const opts = { json: false, skills: join(REPO, ".agents", "skills"), paths: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if (argv[i] === "--skills" && argv[i + 1]) opts.skills = resolve(argv[++i]);
    else if (argv[i].startsWith("--")) return undefined;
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
    process.stderr.write("read-lines: the skills folder does not exist\n");
    return 2;
  }
  let report;
  try { report = readLines(opts.paths, opts.skills); } catch (e) {
    process.stderr.write(`read-lines: ${e.message}\n`);
    return 2;
  }
  process.stdout.write(opts.json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
