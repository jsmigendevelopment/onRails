#!/usr/bin/env node
// #3302 slice 2: a reusable reading example for a returning coordinator who already loaded the coordinate entry, has a
// cached board from its last sweep and no GitHub API quota left. It finds the smallest complete passages of
// coordinate/references/local-mode.md that say what continues locally, when the next API read is safe (the reset
// time) and what to do before resuming, by stable anchors (each passage runs from its start line up to its end line,
// trailing blank lines left out, inside one section):
//   1. "## Low or exhausted API" up to "## Pick the case": the under-20% stop rule, the reset timing (the later of the
//      two `reset` times, or `retry-after` for a secondary limit), the FYI with that time, and the cache hand-off;
//   2. "7. **Rate-limited:**" up to "8. **Another host:**": pick and claim only from the cache, and "After the limit",
//      the queue replay that resumes API calls and leaves local mode.
// Each passage becomes one structured synthetic Read call (offset/limit computed from the current file, never
// hard-coded), priced with scripts/lean/read-lines.mjs. The control is one Read of the whole file, priced the same way,
// once per skill mirror.
// A replay estimate only: synthetic markers, no session log, no model call, not live evidence, no change to required reads.
// Read-only apart from one temporary log folder it removes again. No network.
//   node scripts/lean/examples/selection-return-budget/replay.mjs [--json] [--skills <dir>]...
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
const REL = "coordinate/references/local-mode.md";
export const LABEL = "Replay estimate from synthetic Read calls: the selected passages beside one Read of the whole file. Not live evidence, not billed tokens, not a change to required reads.";

const bare = (l) => l.replace(/\r?\n$/, "");

/** One passage, from the line starting with `start` up to the line starting with `end` (not included), inside one
 *  section, trailing blank lines left out, as 1-based Read bounds. */
export function passage(text, { start: from, end: to }) {
  const lines = splitLines(text);
  const start = lines.findIndex((l) => bare(l).startsWith(from));
  if (start < 0) throw new Error(`no "${from}" line`);
  const next = lines.findIndex((l, i) => i > start && /^## /.test(l));
  let end = lines.findIndex((l, i) => i > start && bare(l).startsWith(to));
  if (end < 0 || (next >= 0 && end > next)) throw new Error(`no "${to}" line in the section of "${from}"`);
  while (end > start + 1 && bare(lines[end - 1]).trim() === "") end -= 1;
  const picked = lines.slice(start, end);
  return { offset: start + 1, limit: picked.length, text: picked.join("") };
}

/** Every passage of the example, in file order, refusing overlaps. */
export function passages(text) {
  const ps = EXAMPLE.passages.map((a) => passage(text, a));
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
  const dir = mkdtempSync(join(tmpdir(), "onrails-selection-return-budget-"));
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
    process.stderr.write(`selection-return-budget: ${e.message}\n`);
    return 2;
  }
  process.stdout.write(json ? `${JSON.stringify(r, null, 2)}\n` : format(r));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
