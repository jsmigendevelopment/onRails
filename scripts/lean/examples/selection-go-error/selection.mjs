#!/usr/bin/env node
// #3306 slice 1 (M1, docs/lean-core.md): a returning worker's reading example for one Go convention, how a failed operation is represented.
// The worker has already loaded the build entry and knows the Go guide's lookup, so it opens only the error section of
// build/references/app-conventions-go.md instead of the whole file. The passage is found by its heading text, never by a
// stored line number, and priced through scripts/lean/read-lines.mjs (unchanged) with two structured synthetic Read
// calls per skill tree: the bounded read of the passage, and one whole-file read as the control.
// A replay estimate only: not live evidence, not startup context, not billed tokens, and no change to any required read.
// Read-only on the repo. It writes the two synthetic logs to a temp folder it makes and removes, and uses no network.
//   node scripts/lean/examples/selection-go-error/selection.mjs [--json]
// Output (--json): { label, task, answer, source, trees: [{ tree, passage: { offset, limit, lines, bytes },
//   selected: <read-lines build row>, control: <read-lines build row> }] }. Bytes are UTF-8, from the current files.
// Exit 0: report printed. Exit 2: bad arguments, or the passage's anchors are missing from a tree.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readLines, splitLines } from "../../read-lines.mjs";

const REPO = fileURLToPath(new URL("../../../..", import.meta.url));
const USAGE = "usage: selection.mjs [--json]";
export const TREES = [".agents/skills", ".claude/skills"];
export const SKILL = "build";
export const FILE = "build/references/app-conventions-go.md";
/** The passage runs from this heading line to the line before the next `## ` heading, trailing blank lines left out. */
export const HEADING = "## 5. One error system from day one";
export const LABEL = "Replay estimate: one bounded Read of the error section beside one whole-file Read of the same reference. Not live evidence, not startup context, not billed tokens.";
export const TASK = "A handler must return a service failure. How is the failed operation represented, mapped and sent?";
export const ANSWER = "Inside the service, a failure is an error value: an expected one is an apperror.Error with a Code from the one list "
  + "(validation, unauthenticated, forbidden, not_found, conflict, too_large, rate_limited, internal, unavailable) and a Message that says "
  + "what happened and what to do next; anything else is wrapped with fmt.Errorf(\"...: %w\", err), checked with errors.Is or errors.As, "
  + "never dropped. The handler returns it; the boundary (the error middleware, or the job runner) logs it once and maps it, an unknown "
  + "error becoming internal. The public response is one envelope, {\"ok\": false, \"error\": {\"code\", \"message\", \"requestId\", \"fields\"?}}, "
  + "set once in huma's NewError hook. An unexpected error gets a short message and the request ID only: no stack, SQL or internal name "
  + "reaches the caller.";
export const SOURCE = `${FILE}, from "${HEADING}" to the next "## " heading`;

/** The error section of `text` as a Read selection: { offset (1-based), limit, lines, bytes, text }. Throws when missing. */
export function passage(text) {
  const lines = splitLines(text);
  const bare = (l) => l.replace(/\r?\n$/, "");
  const starts = lines.flatMap((l, i) => (bare(l) === HEADING ? [i] : []));
  if (starts.length !== 1) throw new Error(`expected one "${HEADING}" heading, found ${starts.length}`);
  const start = starts[0];
  let end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  if (end < 0) end = lines.length;
  while (end > start + 1 && bare(lines[end - 1]).trim() === "") end -= 1;
  const picked = lines.slice(start, end);
  const body = picked.join("");
  return { offset: start + 1, limit: picked.length, lines: picked.length, bytes: Buffer.byteLength(body, "utf8"), text: body };
}

/** One structured Read tool call, as a Claude Code JSONL log line. */
export function readCall(input) {
  return JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_synthetic", name: "Read", input }] } });
}

/** The two synthetic logs for one skill tree: the bounded passage read and the whole-file control. */
export function logs(tree, root = REPO) {
  const path = join(root, tree, FILE);
  const sel = passage(readFileSync(path, "utf8"));
  return { passage: sel, selected: `${readCall({ file_path: path, offset: sel.offset, limit: sel.limit })}\n`, control: `${readCall({ file_path: path })}\n` };
}

/** Replays both logs for one tree through read-lines.mjs, writing them into `dir`. */
export function replay(tree, dir, root = REPO) {
  const { passage: sel, selected, control } = logs(tree, root);
  const skills = join(root, tree);
  const price = (name, body) => {
    const log = join(dir, `${tree.replace(/[^A-Za-z0-9]+/g, "-")}-${name}.jsonl`);
    writeFileSync(log, body);
    return readLines([log], skills);
  };
  const s = price("selected", selected);
  const c = price("control", control);
  const { text, ...where } = sel;
  return { tree, passage: where, selected: s.skills[SKILL] ?? s.totals, control: c.skills[SKILL] ?? c.totals, totals: { selected: s.totals, control: c.totals } };
}

/** The whole report for every tree, using a temp folder that is removed before returning. */
export function report(root = REPO) {
  const dir = mkdtempSync(join(tmpdir(), "onrails-selection-go-error-"));
  try {
    return { label: LABEL, task: TASK, answer: ANSWER, source: SOURCE, trees: TREES.map((t) => replay(t, dir, root)) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Plain-text report: the task, the answer, the source and both byte counts per tree. */
export function format(r) {
  const lines = [r.label, "", `Task: ${r.task}`, `Answer: ${r.answer}`, `Source: ${r.source}`, "",
    "| Tree | Passage lines | Selected B | Whole-file B | Not read B | Unresolved | Unpriced |", "|---|---:|---:|---:|---:|---:|---:|"];
  for (const t of r.trees) {
    const miss = t.totals.selected.unresolved + t.totals.control.unresolved;
    const unpriced = t.totals.selected.unpriced + t.totals.control.unpriced;
    lines.push(`| ${t.tree} | ${t.passage.lines} | ${t.selected.selectedBytes} | ${t.control.selectedBytes} | ${t.control.selectedBytes - t.selected.selectedBytes} | ${miss} | ${unpriced} |`);
  }
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  if (argv.some((a) => a !== "--json")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  let r;
  try { r = report(); } catch (e) {
    process.stderr.write(`selection-go-error: ${e.message}\n`);
    return 2;
  }
  process.stdout.write(argv.includes("--json") ? `${JSON.stringify(r, null, 2)}\n` : format(r));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
