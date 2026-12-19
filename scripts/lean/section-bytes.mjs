#!/usr/bin/env node
// #2617 (for #2481 and #2482): breaks each target's expanded instruction bytes, the `instructions` part of
// context-size.mjs, down by AGENTS.md `## ` heading, so the lean-core work can see which root sections cost the most.
// Per target: the preamble before the first heading, one row per heading, and the import wrapper (the target's own
// instruction file around its @AGENTS.md import, for example CLAUDE.md). The rows add up to context-size's number.
// It reuses context-size's expansion, so the two reports never disagree, and context-size's own output is unchanged.
// Output holds target names, AGENTS.md headings and counts only, never file text. Read-only: no network, no git.
// Usage:  node scripts/lean/section-bytes.mjs [--json] [--root <repo>]
// Exit 0: a report. Exit 2: bad arguments.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BYTES_PER_TOKEN, TARGETS, expand } from "./context-size.mjs";

const USAGE = "Usage: node scripts/lean/section-bytes.mjs [--json] [--root <repo>]";
/** The shared root file whose headings the report breaks down. */
export const CORE = "AGENTS.md";

const bytesOf = (text) => Buffer.byteLength(text, "utf8");
const tokensOf = (bytes) => Math.ceil(bytes / BYTES_PER_TOKEN);
const row = (part, label, bytes) => ({ part, label, bytes, tokens: tokensOf(bytes) });

// #2891 slice 3: a fence closes only on a run of its own marker character at least as long as the one that opened it,
// with nothing after but spaces, so a "~~~" example line inside a "~~~~" fence stays inside it (CommonMark rules).
const OPEN_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** The fence a line opens, or null. A backtick fence's info string can't hold a backtick. */
export function openFence(line) {
  const m = OPEN_FENCE.exec(line);
  if (!m || (m[1][0] === "`" && m[2].includes("`"))) return null;
  return { marker: m[1][0], length: m[1].length };
}

/** Whether `line` closes `fence`: the same marker, at least as many, then only spaces. */
export function closesFence(line, fence) {
  const m = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
  return Boolean(m) && m[1][0] === fence.marker && m[1].length >= fence.length;
}

/** `text` split at each `## ` heading outside a code fence: the preamble, then one row per heading, in file order. */
export function sections(text) {
  const rows = [row("preamble", "preamble (before the first heading)", 0)];
  let fence = null;
  for (const line of text.split("\n")) {
    const wasFenced = fence !== null;
    if (fence) {
      if (closesFence(line, fence)) fence = null;
    } else fence = openFence(line);
    const heading = !wasFenced && !fence && /^## +(.+?)\s*$/.exec(line);
    if (heading) rows.push(row("section", `## ${heading[1]}`, 0));
    rows[rows.length - 1].bytes += bytesOf(line) + 1; // + the "\n" that split() took out
  }
  rows[rows.length - 1].bytes -= 1; // the last line has no "\n" after it
  return rows.map((r) => row(r.part, r.label, r.bytes));
}

/** One target's rows: the AGENTS.md breakdown plus the wrapper, or its own text's breakdown when it doesn't import AGENTS.md. */
export function breakdownTarget(root, target) {
  const file = TARGETS[target].instructions;
  const own = expand(root, file).text;
  const total = bytesOf(own);
  const core = expand(root, CORE).text;
  const imported = file !== CORE && core !== "" && own.includes(core);
  const rows = sections(imported ? core : own);
  if (imported) rows.push(row("wrapper", `import wrapper (${file} around its @${CORE} import)`, total - bytesOf(core)));
  return { target, rows, bytes: total, tokens: tokensOf(total) };
}

/** Every target, broken down in `root`. */
export function breakdownAll(root) {
  return { bytesPerToken: BYTES_PER_TOKEN, targets: Object.keys(TARGETS).map((target) => breakdownTarget(root, target)) };
}

/** The plain-text report. */
export function format(report) {
  const line = (bytes, tokens, label) => `${String(bytes).padStart(8)}  ${`~${tokens}`.padStart(7)}  ${label}`;
  const lines = [`Expanded instructions by ${CORE} heading (bytes, ~tokens at ${report.bytesPerToken} bytes per token)`];
  for (const t of report.targets) {
    lines.push("", t.target);
    for (const r of t.rows) lines.push(line(r.bytes, r.tokens, r.label));
    lines.push(line(t.bytes, t.tokens, "total (context-size instructions)"));
  }
  return lines.join("\n") + "\n";
}

function main(argv) {
  const at = argv.indexOf("--root");
  if (at !== -1 && !argv[at + 1]) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const root = at === -1 ? fileURLToPath(new URL("../..", import.meta.url)) : argv[at + 1];
  const report = breakdownAll(root);
  process.stdout.write(argv.includes("--json") ? JSON.stringify(report, null, 2) + "\n" : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
