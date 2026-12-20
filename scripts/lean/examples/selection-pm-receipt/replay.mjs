#!/usr/bin/env node
// #3307 slice 1 (M1, docs/lean-core.md): a task-specific reading example for a returning worker. Task: a PM passes an
// existing request to another session and needs the receipt rule and the pointer to the full handoff steps in
// ask/SKILL.md. The passage is found by its heading anchors in task.json, never by stored line numbers, so it follows
// the file as it changes. It prices one bounded synthetic Read of that passage against one whole-file Read (the
// control) through scripts/lean/read-lines.mjs, unchanged. A replay estimate only: not live evidence, not a change to
// required reads. Writes two synthetic JSONL logs to a temp folder, removes them, prints to stdout. No network, no model.
//   node scripts/lean/examples/selection-pm-receipt/replay.mjs [--json] [--skills <dir>]
// Output (--json): { kind, task, source, answer, offset, limit, passageBytes, selected, control, savedBytes }, where
// selected and control are read-lines.mjs totals. Exit 2: bad arguments, a missing skills folder or an anchor not found.
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readLines, splitLines } from "../../read-lines.mjs";

const REPO = fileURLToPath(new URL("../../../..", import.meta.url));
const USAGE = "usage: replay.mjs [--json] [--skills <dir>]";
/** The task, its anchors, answer and checks. */
export const TASK = JSON.parse(readFileSync(new URL("./task.json", import.meta.url), "utf8"));

/** The complete section from the `start` heading up to, not including, the `stop` heading, as 1-based offset and limit. */
export function passage(text, start = TASK.start, stop = TASK.stop) {
  const lines = splitLines(text);
  const bare = lines.map((l) => l.replace(/\r?\n$/, ""));
  const first = bare.indexOf(start);
  if (first < 0 || bare.indexOf(start, first + 1) >= 0) throw new Error("the start heading is missing or not unique");
  const level = start.match(/^#+ /)?.[0];
  const next = bare.findIndex((l, i) => i > first && level && l.startsWith(level));
  if (next < 0 || bare[next] !== stop) throw new Error("the stop heading is not the next heading of the same level");
  const picked = lines.slice(first, next);
  return { offset: first + 1, limit: picked.length, text: picked.join("") };
}

/** Prices the bounded read and the whole-file control from the skills folder `dir`. */
export function replay(dir) {
  const found = passage(readFileSync(join(dir, TASK.source), "utf8"));
  const file = `/synthetic/.agents/skills/${TASK.source}`; // a path read-lines.mjs maps to the skill, naming no checkout
  const call = (input) => `${JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input }] } })}\n`;
  const tmp = mkdtempSync(join(tmpdir(), "onrails-selection-receipt-"));
  try {
    writeFileSync(join(tmp, "bounded.jsonl"), call({ file_path: file, offset: found.offset, limit: found.limit }));
    writeFileSync(join(tmp, "whole.jsonl"), call({ file_path: file }));
    const selected = readLines([join(tmp, "bounded.jsonl")], dir).totals;
    const control = readLines([join(tmp, "whole.jsonl")], dir).totals;
    return {
      kind: TASK.kind, task: TASK.task, source: TASK.source, answer: TASK.answer, offset: found.offset, limit: found.limit,
      passageBytes: Buffer.byteLength(found.text, "utf8"), selected, control, savedBytes: control.selectedBytes - selected.selectedBytes,
    };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function main(argv) {
  let json = false;
  let dir = join(REPO, ".agents", "skills");
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--skills" && argv[i + 1]) dir = resolve(argv[++i]);
    else { process.stderr.write(`${USAGE}\n`); return 2; }
  }
  if (!existsSync(join(dir, TASK.source))) { process.stderr.write("replay: the skills folder has no ask/SKILL.md\n"); return 2; }
  let r;
  try { r = replay(dir); } catch (e) { process.stderr.write(`replay: ${e.message}\n`); return 2; }
  process.stdout.write(json ? `${JSON.stringify(r, null, 2)}\n` : [
    `Task: ${r.task}`, `Source: ${r.source}, "${TASK.start}" up to "${TASK.stop}".`, `Answer: ${r.answer}`,
    `Passage: ${r.selected.selectedBytes} bytes in ${r.selected.selectedLines} lines. Whole file: ${r.control.selectedBytes} bytes. Not read: ${r.savedBytes} bytes.`,
    `Unresolved reads: ${r.selected.unresolved + r.control.unresolved}. ${r.kind}`, "",
  ].join("\n"));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
