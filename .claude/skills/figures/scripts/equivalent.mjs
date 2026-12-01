// Prints a figure's text equivalent in Markdown, made from the same spec as the drawing (#1115).
//   node .agents/skills/figures/scripts/equivalent.mjs <spec.json>
// A flow becomes an ordered list of steps in reading order, each with its labelled edges; a table, a Markdown table
// with the same header and rows; a stack, a table of layers top first; a bar chart, a table of label, value and unit.
// The spec is checked first: on a problem it prints the problems like check-spec.mjs and exits 1. Usage error: 2.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkSpec, loadSpec, shown } from "./check-spec.mjs";

/** One line of plain text, with the characters Markdown would read as syntax escaped. */
export function md(value) {
  return String(value).replace(/\s+/g, " ").trim().replace(/[\\`*_[\]<>|#!~&]/g, "\\$&").replace(/^[-+=]/, "\\$&");
}

const row = (cells) => `| ${cells.map(md).join(" | ")} |`;
const table = (header, rows) => [row(header), `|${header.map(() => "---").join("|")}|`, ...rows.map(row)].join("\n");

/** The flow's nodes in reading order: from the start, breadth first, following the edges in the order they are listed. */
export function readingOrder(spec) {
  const order = [spec.start];
  for (let i = 0; i < order.length; i++) {
    for (const edge of spec.edges) if (edge.from === order[i] && !order.includes(edge.to)) order.push(edge.to);
  }
  return order;
}

function flow(spec) {
  const order = readingOrder(spec);
  const labels = new Map(spec.nodes.map((n) => [n.id, n.label]));
  const lines = [];
  order.forEach((id, index) => {
    lines.push(`${index + 1}. ${md(labels.get(id))}`);
    for (const edge of spec.edges.filter((e) => e.from === id)) {
      lines.push(`   - ${md(edge.label)}: step ${order.indexOf(edge.to) + 1}, ${md(labels.get(edge.to))}`);
    }
  });
  return lines.join("\n");
}

/** The Markdown text equivalent of a spec that passed checkSpec. */
export function equivalent(spec) {
  if (spec.type === "flow") return flow(spec);
  if (spec.type === "table") return table(spec.header, spec.rows.map((r) => r.cells));
  if (spec.type === "stack") return table(["Layer, top first", "Job"], spec.layers.map((l) => [l.label, l.job]));
  return table(["Label", "Value", "Unit"], spec.bars.map((b) => [b.label, String(b.value), b.unit ?? spec.unit]));
}

function main(argv) {
  if (argv.length !== 1 || argv[0].startsWith("--")) {
    console.error("Usage: equivalent.mjs <spec.json>");
    return 2;
  }
  const loaded = loadSpec(argv[0]);
  const problems = loaded.problems ?? checkSpec(loaded.spec);
  if (problems.length > 0) {
    for (const p of problems) console.error(`${shown(argv[0])}: ${p}`);
    return 1;
  }
  console.log(equivalent(loaded.spec));
  return 0;
}

/** True when node started this file, also through a symlinked path (as in check-prose.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
