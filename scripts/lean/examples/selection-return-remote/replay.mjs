#!/usr/bin/env node
// #3302 slice 3: a reusable reading example for a returning coordinator who already loaded the coordinate entry and
// works in a repository that exists only on the workstation (`git remote` prints nothing). It finds the smallest
// complete passage of coordinate/references/local-mode.md that says which local work goes on and what stays pending:
// from the "## Every case" heading through the "## No remote" section, up to the next "## " heading (so the push-only
// case is left out). It turns that into one structured synthetic Read call (offset/limit computed from the current
// file, never hard-coded) and prices it with scripts/lean/read-lines.mjs beside the whole file as the control, once
// per skill mirror.
// A replay estimate only: synthetic markers, no session log, no model call, not live evidence, no change to required reads.
// Read-only apart from one temporary log folder it removes again. No network.
//   node scripts/lean/examples/selection-return-remote/replay.mjs [--json] [--skills <dir>]...
// Output (--json): { label, task, answer, source, command, mirrors: { <tree>: { offset, limit, passageBytes, fileBytes,
//   report } } }, where report is read-lines.mjs's own --json report for the synthetic log against that tree.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readLines, splitLines } from "../../read-lines.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO = fileURLToPath(new URL("../../../..", import.meta.url));
export const EXAMPLE = JSON.parse(readFileSync(join(HERE, "example.json"), "utf8"));
const REL = "coordinate/references/local-mode.md";
export const LABEL = "Replay estimate from a synthetic Read call: the selected passage beside the whole file. Not live evidence, not billed tokens, not a change to required reads.";

/** From the start heading through the "through" section, up to the next "## " heading, trailing blank lines left out, as 1-based Read bounds. */
export function passage(text) {
  const lines = splitLines(text);
  const bare = (l) => l.replace(/\r?\n$/, "");
  const start = lines.findIndex((l) => bare(l) === EXAMPLE.passage.start);
  if (start < 0) throw new Error(`no "${EXAMPLE.passage.start}" heading`);
  const through = lines.findIndex((l, i) => i > start && bare(l) === EXAMPLE.passage.through);
  if (through < 0) throw new Error(`no "${EXAMPLE.passage.through}" heading after "${EXAMPLE.passage.start}"`);
  let end = lines.findIndex((l, i) => i > through && /^## /.test(l));
  if (end < 0) end = lines.length;
  while (end > through + 1 && bare(lines[end - 1]).trim() === "") end -= 1;
  const picked = lines.slice(start, end);
  return { offset: start + 1, limit: picked.length, text: picked.join("") };
}

/** One structured synthetic Read call (Claude Code JSONL tool_use) of the passage, under a synthetic project path. */
export function syntheticRead(tree, offset, limit) {
  const mirror = /(^|\/)\.claude\/skills\/?$/.test(tree) ? ".claude/skills" : ".agents/skills";
  const file_path = `/synthetic-project/${mirror}/${REL}`;
  return JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "synthetic-read-1", name: "Read", input: { file_path, offset, limit } }] } });
}

/** Prices the passage read against one skills folder with read-lines.mjs. */
export function replayTree(skillsDir, tree = relative(REPO, skillsDir)) {
  const text = readFileSync(join(skillsDir, REL), "utf8");
  const p = passage(text);
  const dir = mkdtempSync(join(tmpdir(), "onrails-selection-return-remote-"));
  try {
    writeFileSync(join(dir, "synthetic.jsonl"), `${syntheticRead(tree, p.offset, p.limit)}\n`);
    const report = readLines([dir], skillsDir);
    return { offset: p.offset, limit: p.limit, passageBytes: Buffer.byteLength(p.text, "utf8"), fileBytes: Buffer.byteLength(text, "utf8"), report };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function replay(dirs = EXAMPLE.mirrors.map((m) => join(REPO, m))) {
  const mirrors = Object.fromEntries(dirs.map((d) => [relative(REPO, d) || d, replayTree(d)]));
  return { label: LABEL, task: EXAMPLE.task, answer: EXAMPLE.answer, source: EXAMPLE.source, command: EXAMPLE.command, mirrors };
}

function format(r) {
  const lines = [r.label, "", `Task: ${r.task}`, `Answer: ${r.answer}`, `Source: ${r.source}`, ""];
  for (const [tree, m] of Object.entries(r.mirrors)) {
    const t = m.report.totals;
    lines.push(`${tree}: Read offset ${m.offset}, limit ${m.limit}: ${t.selectedBytes} B selected vs ${t.fullBytes} B whole file (${t.savedBytes} B not read). Unresolved ${t.unresolved}, unpriced ${t.unpriced}.`);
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
    process.stderr.write(`selection-return-remote: ${e.message}\n`);
    return 2;
  }
  process.stdout.write(json ? `${JSON.stringify(r, null, 2)}\n` : format(r));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
