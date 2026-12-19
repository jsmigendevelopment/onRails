#!/usr/bin/env node
// #2667 (for #2481, #2482): splits each target's SessionStart hook bytes into the fixed text the hook always prints
// (header, "### docs/state.md" line, footer and every separator, each counted once) and the docs/state.md excerpt.
// It reuses context-size.mjs's hookText, so fixed + excerpt is that script's "hook" part, byte for byte, and the
// startup totals stay as they are. Bytes are UTF-8. Read-only: local files only, no network, no git, no writes.
// Output holds target names, hook config paths and byte counts only, never the excerpt's text.
//   node scripts/lean/hook-cost.mjs [--json] [--root <repo>]
// Exit 0: report printed. Exit 2: bad arguments.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BYTES_PER_TOKEN, TARGETS, hookText } from "./context-size.mjs";

const USAGE = "usage: hook-cost.mjs [--json] [--root <repo>]";
export const LABEL = "SessionStart hook bytes per target: fixed text (separators once) plus the docs/state.md excerpt.";

// The line hookText prints just before the excerpt. The excerpt then runs to the blank line before the footer.
const EXCERPT_MARK = "\n### docs/state.md\n";

const bytesOf = (text) => Buffer.byteLength(text, "utf8");
const count = (bytes) => ({ bytes, tokens: Math.ceil(bytes / BYTES_PER_TOKEN) });

/** The state excerpt inside one hook text, or "" when the hook prints none (no hook, or no docs/state.md). */
export function excerptOf(text) {
  const at = text.indexOf(EXCERPT_MARK);
  if (at === -1) return "";
  const start = at + EXCERPT_MARK.length;
  const end = text.lastIndexOf("\n\n");
  return end > start ? text.slice(start, end) : "";
}

/** One target's hook split into fixed and excerpt bytes. */
export function hookCost(root, target) {
  const hooks = TARGETS[target].hooks;
  const text = hookText(root, hooks);
  const total = bytesOf(text);
  const excerpt = bytesOf(excerptOf(text));
  return { target, hooks, fixed: count(total - excerpt), excerpt: count(excerpt), total: count(total) };
}

/** Every target, measured in `root`, and the sums across them. */
export function measureAll(root) {
  const targets = Object.keys(TARGETS).map((target) => hookCost(root, target));
  const sum = (key) => count(targets.reduce((n, t) => n + t[key].bytes, 0));
  return { bytesPerToken: BYTES_PER_TOKEN, targets, totals: { fixed: sum("fixed"), excerpt: sum("excerpt"), total: sum("total") } };
}

/** Plain-text report: target names and counts only. */
export function format(report) {
  const t = report.totals;
  return [
    LABEL,
    `Tokens ≈ bytes / ${report.bytesPerToken}.`,
    "",
    "| Target | Hook config | Fixed | Excerpt | Total |",
    "|---|---|---|---|---|",
    ...report.targets.map((r) => `| ${r.target} | ${r.hooks} | ${r.fixed.bytes} | ${r.excerpt.bytes} | ${r.total.bytes} |`),
    `| all | | ${t.fixed.bytes} | ${t.excerpt.bytes} | ${t.total.bytes} |`,
  ].join("\n") + "\n";
}

function parse(argv) {
  const opts = { json: false, root: fileURLToPath(new URL("../..", import.meta.url)) };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if (argv[i] === "--root" && argv[i + 1]) opts.root = argv[++i];
    else return null;
  }
  return opts;
}

function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const report = measureAll(opts.root);
  process.stdout.write(opts.json ? `${JSON.stringify({ label: LABEL, ...report }, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
