#!/usr/bin/env node
// #3300 slice 2: a reusable reading example for a returning builder who already loaded the build entry and must check
// the contract of a documented public endpoint that gains a response field. It finds the smallest complete passages of
// build/references/app-conventions.md that answer it, by their heading anchors (each from its heading up to the next
// "## " heading, trailing blank lines left out). The two rules sit in separate sections, so both are kept:
//   1. "## 8. A versioned API from day one": what is breaking, /api/v2, Deprecation and Sunset, per-version schemas;
//   2. "## 15. OpenAPI for every public route": one generated document per version, from the same Zod schemas.
// Each passage becomes one structured synthetic Read call (offset/limit computed from the current file, never
// hard-coded), priced with scripts/lean/read-lines.mjs. The control is one Read of the whole file, priced the same way,
// once per skill mirror.
// A replay estimate only: synthetic markers, no session log, no model call, not live evidence, no change to required reads.
// Read-only apart from one temporary log folder it removes again. No network.
//   node scripts/lean/examples/selection-module-api/replay.mjs [--json] [--skills <dir>]...
// Output (--json): { label, task, answer, source, command, mirrors: { <tree>: { reads: [{ offset, limit }],
//   passageBytes, fileBytes, report, control } } }, where report and control are read-lines.mjs's own --json reports
//   for the passage reads and for the one whole-file read against that tree.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readLines, splitLines } from "../../read-lines.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO = fileURLToPath(new URL("../../../..", import.meta.url));
export const EXAMPLE = JSON.parse(readFileSync(join(HERE, "example.json"), "utf8"));
const REL = "build/references/app-conventions.md";
export const LABEL = "Replay estimate from synthetic Read calls: the selected passages beside one Read of the whole file. Not live evidence, not billed tokens, not a change to required reads.";

const bare = (l) => l.replace(/\r?\n$/, "");

/** One section, from the heading `start` up to the next "## " heading, trailing blank lines left out, as 1-based Read bounds. */
export function passage(text, heading) {
  const lines = splitLines(text);
  const start = lines.findIndex((l) => bare(l) === heading);
  if (start < 0) throw new Error(`no "${heading}" heading`);
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end < 0) end = lines.length;
  while (end > start + 1 && bare(lines[end - 1]).trim() === "") end -= 1;
  const picked = lines.slice(start, end);
  return { offset: start + 1, limit: picked.length, text: picked.join("") };
}

/** Every passage of the example, in file order, refusing overlaps. */
export function passages(text) {
  const ps = EXAMPLE.passages.map((a) => passage(text, a.start));
  for (let i = 1; i < ps.length; i += 1) {
    if (ps[i].offset < ps[i - 1].offset + ps[i - 1].limit) throw new Error(`passage ${i + 1} overlaps or precedes passage ${i}`);
  }
  return ps;
}

/** One structured synthetic Read call (Claude Code JSONL tool_use) under a synthetic project path; no bounds = whole file. */
export function syntheticRead(tree, offset, limit, id = 1) {
  const mirror = /(^|\/)\.claude\/skills\/?$/.test(tree) ? ".claude/skills" : ".agents/skills";
  const file_path = `/synthetic-project/${mirror}/${REL}`;
  return JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: `synthetic-read-${id}`, name: "Read", input: { file_path, offset, limit } }] } });
}

function price(lines, skillsDir) {
  const dir = mkdtempSync(join(tmpdir(), "onrails-selection-module-api-"));
  try {
    writeFileSync(join(dir, "synthetic.jsonl"), `${lines.join("\n")}\n`);
    return readLines([dir], skillsDir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Prices the passage reads and the whole-file control against one skills folder with read-lines.mjs. */
export function replayTree(skillsDir, tree = relative(REPO, skillsDir)) {
  const text = readFileSync(join(skillsDir, REL), "utf8");
  const ps = passages(text);
  const report = price(ps.map((p, i) => syntheticRead(tree, p.offset, p.limit, i + 1)), skillsDir);
  const control = price([syntheticRead(tree)], skillsDir);
  return {
    reads: ps.map(({ offset, limit }) => ({ offset, limit })),
    passageBytes: ps.reduce((t, p) => t + Buffer.byteLength(p.text, "utf8"), 0),
    fileBytes: Buffer.byteLength(text, "utf8"),
    report,
    control,
  };
}

export function replay(dirs = EXAMPLE.mirrors.map((m) => join(REPO, m))) {
  const mirrors = Object.fromEntries(dirs.map((d) => [relative(REPO, d) || d, replayTree(d)]));
  return { label: LABEL, task: EXAMPLE.task, answer: EXAMPLE.answer, source: EXAMPLE.source, command: EXAMPLE.command, mirrors };
}

function format(r) {
  const lines = [r.label, "", `Task: ${r.task}`, `Answer: ${r.answer}`, `Source: ${r.source}`, ""];
  for (const [tree, m] of Object.entries(r.mirrors)) {
    const t = m.report.totals;
    const c = m.control.totals;
    const reads = m.reads.map((x) => `offset ${x.offset} limit ${x.limit}`).join("; ");
    lines.push(`${tree}: ${t.reads} Reads (${reads}): ${t.selectedBytes} B selected vs ${c.selectedBytes} B for one Read of the whole file (${c.selectedBytes - t.selectedBytes} B not read). Unresolved ${t.unresolved}, unpriced ${t.unpriced}.`);
  }
  lines.push("", `Repeat: ${r.command}`, "");
  return lines.join("\n");
}

function main(argv) {
  const dirs = [];
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--skills" && argv[i + 1]) dirs.push(resolve(argv[++i]));
    else {
      process.stderr.write("usage: replay.mjs [--json] [--skills <dir>]...\n");
      return 2;
    }
  }
  let r;
  try { r = replay(dirs.length ? dirs : undefined); } catch (e) {
    process.stderr.write(`selection-module-api: ${e.message}\n`);
    return 2;
  }
  process.stdout.write(json ? `${JSON.stringify(r, null, 2)}\n` : format(r));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
