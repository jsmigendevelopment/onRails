// Checks a figure spec before anything is drawn (#1115): its fields, IDs, links, reachability, row widths and units.
//   node .agents/skills/figures/scripts/check-spec.mjs <spec.json>...
// Prints one line per problem, "<file>: <what> <id>: <problem>", and exits 1 when there is any, 2 on a usage error,
// else 0. The format is in ../references/spec.md. Dependency-free, Node 22+.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const TYPES = ["flow", "table", "stack", "bar"];
const USAGE = "Usage: check-spec.mjs <spec.json>...";
const ID = /^[a-z][a-z0-9-]{0,63}$/;
const MAX_ITEMS = 500;

// Each field: [kind, required]. A list names the item shape its entries follow.
const BASE = { type: ["text", true], id: ["id", true], title: ["text", false], question: ["text", true], alt: ["text", true], source: ["text", true] };
const FIELDS = {
  flow: { start: ["id", true], nodes: ["list:node", true], edges: ["list:edge", true] },
  table: { header: ["texts", true], rows: ["list:row", true] },
  stack: { layers: ["list:layer", true] },
  bar: { unit: ["text", false], bars: ["list:bar", true] },
};
const ITEMS = {
  node: { id: ["id", true], label: ["text", true] },
  edge: { id: ["id", true], from: ["id", true], to: ["id", true], label: ["text", true] },
  row: { id: ["id", true], cells: ["cells", true] },
  layer: { id: ["id", true], label: ["text", true], job: ["text", true] },
  bar: { id: ["id", true], label: ["text", true], value: ["number", true], unit: ["text", false] },
};

/** Shows control, bidi and other invisible characters as <U+XXXX>, so an echoed value can't hide or reorder text. */
export function shown(value) {
  return String(value).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (c) => `<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}>`);
}

const isText = (v) => typeof v === "string" && /\S/.test(v);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The problem with one value of a kind, or null. */
function kindProblem(kind, name, value) {
  if (kind === "text") return isText(value) ? null : `"${name}" must be text`;
  if (kind === "id") return typeof value === "string" && ID.test(value) ? null : `"${name}" must be an ID: a lowercase letter, then letters, digits or dashes`;
  if (kind === "number") return typeof value === "number" && Number.isFinite(value) ? null : `"${name}" must be a finite number`;
  if (kind === "texts") return Array.isArray(value) && value.length > 0 && value.length <= MAX_ITEMS && value.every(isText) ? null : `"${name}" must be a list of text`;
  if (kind === "cells") {
    const cell = (c) => isText(c) || (typeof c === "number" && Number.isFinite(c));
    return Array.isArray(value) && value.length <= MAX_ITEMS && value.every(cell) ? null : `"${name}" must be a list of text or finite numbers`;
  }
  return Array.isArray(value) && value.length <= MAX_ITEMS ? null : `"${name}" must be a list of at most ${MAX_ITEMS}`;
}

/** Problems with an object's fields against a shape: unknown fields, missing ones and wrong kinds. */
function fieldProblems(obj, shape, who) {
  const out = [];
  for (const key of Object.keys(obj)) if (!Object.hasOwn(shape, key)) out.push(`${who}: unknown field "${shown(key)}"`);
  for (const [key, [kind, required]] of Object.entries(shape)) {
    if (!Object.hasOwn(obj, key)) {
      if (required) out.push(`${who}: missing "${key}"`);
      continue;
    }
    const problem = kindProblem(kind, key, obj[key]);
    if (problem) out.push(`${who}: ${problem}`);
  }
  return out;
}

/** "edge e2", or "edge #2" when the item has no usable ID. */
const label = (what, item, index) => `${what} ${isObject(item) && typeof item.id === "string" && ID.test(item.id) ? item.id : `#${index + 1}`}`;

/** The items of each list field, checked one by one; returns { items: [{ what, item, who }], problems }. */
function itemProblems(spec, shape) {
  const items = [];
  const problems = [];
  for (const [key, [kind]] of Object.entries(shape)) {
    if (!kind.startsWith("list:") || !Array.isArray(spec[key]) || spec[key].length > MAX_ITEMS) continue;
    const what = kind.slice(5);
    spec[key].forEach((item, index) => {
      const who = label(what, item, index);
      if (!isObject(item)) return problems.push(`${who}: must be an object`);
      items.push({ what, item, who });
      problems.push(...fieldProblems(item, ITEMS[what], who));
    });
  }
  return { items, problems };
}

/** One problem for each ID used a second time, anywhere in the spec. */
function duplicateProblems(items) {
  const first = new Map();
  const out = [];
  for (const { item, who } of items) {
    if (typeof item.id !== "string" || !ID.test(item.id)) continue;
    if (first.has(item.id)) out.push(`${who}: duplicate ID, also used by ${first.get(item.id)}`);
    else first.set(item.id, who);
  }
  return out;
}

/** Edges to missing nodes, a start that is no node, and nodes no path reaches from the start. */
function flowProblems(spec) {
  if (!Array.isArray(spec.nodes) || !Array.isArray(spec.edges)) return [];
  const nodes = new Set(spec.nodes.filter(isObject).map((n) => n.id));
  const edges = spec.edges.filter(isObject);
  const out = [];
  spec.edges.forEach((edge, index) => {
    for (const end of isObject(edge) ? ["from", "to"] : []) {
      if (typeof edge[end] === "string" && ID.test(edge[end]) && !nodes.has(edge[end])) out.push(`${label("edge", edge, index)}: unknown node "${edge[end]}"`);
    }
  });
  if (typeof spec.start !== "string" || !ID.test(spec.start)) return out;
  if (!nodes.has(spec.start)) return [...out, `figure: start "${spec.start}" is not a node`];
  const reached = new Set([spec.start]);
  const queue = [spec.start];
  for (let i = 0; i < queue.length; i++) {
    for (const edge of edges) {
      if (edge.from === queue[i] && nodes.has(edge.to) && !reached.has(edge.to)) {
        reached.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  spec.nodes.forEach((node, index) => {
    if (isObject(node) && nodes.has(node.id) && !reached.has(node.id)) out.push(`${label("node", node, index)}: no path from start "${spec.start}"`);
  });
  return out;
}

/** Rows whose cell count differs from the header. */
function tableProblems(spec) {
  if (!Array.isArray(spec.header) || !Array.isArray(spec.rows)) return [];
  const width = spec.header.length;
  return spec.rows.flatMap((row, index) =>
    isObject(row) && Array.isArray(row.cells) && row.cells.length !== width ? [`${label("row", row, index)}: ${row.cells.length} cells, the header has ${width}`] : []);
}

/** Bars with no unit of their own when the figure sets none, and bars on one scale whose units differ (#1159). */
function barProblems(spec) {
  if (!Array.isArray(spec.bars)) return [];
  const figureUnit = isText(spec.unit) ? spec.unit.trim() : null;
  const out = [];
  const units = new Set();
  spec.bars.forEach((bar, index) => {
    if (!isObject(bar)) return;
    const unit = isText(bar.unit) ? bar.unit.trim() : figureUnit;
    if (unit === null && !Object.hasOwn(bar, "unit") && figureUnit === null) out.push(`${label("bar", bar, index)}: no unit; set "unit" on the bar or the figure`);
    else if (unit !== null) units.add(unit);
  });
  if (units.size > 1) out.push(`figure: bars use more than one unit (${[...units].map(shown).join(", ")}); a bar chart has one unit, so make one figure for each`);
  return out;
}

/** One line for each list over the limit, found before any item is read, so an oversized spec is never walked. */
function oversized(spec, shape) {
  return Object.entries(shape)
    .filter(([key, [kind]]) => (kind.startsWith("list:") || kind === "texts") && Array.isArray(spec[key]) && spec[key].length > MAX_ITEMS)
    .map(([key]) => `figure: "${key}" has ${spec[key].length} items, over the limit of ${MAX_ITEMS}`);
}

/** Every problem with a parsed spec, as lines; empty when it passes. */
export function checkSpec(spec) {
  if (!isObject(spec)) return ["figure: the spec must be a JSON object"];
  if (!TYPES.includes(spec.type)) {
    const found = Object.hasOwn(spec, "type") ? `type "${shown(spec.type)}" is not allowed` : `missing "type"`;
    return [`figure: ${found}; use one of ${TYPES.join(", ")}`];
  }
  const shape = { ...BASE, ...FIELDS[spec.type] };
  const big = oversized(spec, shape);
  if (big.length > 0) return big;
  const { items, problems } = itemProblems(spec, shape);
  const rules = { flow: flowProblems, table: tableProblems, stack: () => [], bar: barProblems };
  return [...fieldProblems(spec, shape, "figure"), ...problems, ...duplicateProblems(items), ...rules[spec.type](spec)];
}

/** Every key written twice in one JSON object, in one pass over text that JSON.parse already accepted. JSON.parse
 * keeps the last copy without a word, so a second "alt" or "unit" would hide the first. */
export function repeatedKeys(text) {
  const out = [];
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const top = stack.at(-1);
    if (c === "{") stack.push({ keys: new Set(), key: true });
    else if (c === "[") stack.push(null);
    else if (c === "}" || c === "]") stack.pop();
    else if (c === "," && top) top.key = true;
    else if (c === ":" && top) top.key = false;
    else if (c === '"') {
      let end = i + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      if (top?.key) {
        const key = JSON.parse(text.slice(i, end + 1));
        if (top.keys.has(key)) out.push(`figure: the key "${shown(key)}" appears twice in one object`);
        top.keys.add(key);
      }
      i = end;
    }
  }
  return out;
}

/** Reads and parses a spec file; returns { spec } or { problems } when it can't be read, isn't JSON or repeats a key. */
export function loadSpec(path) {
  let text;
  let spec;
  try {
    text = readFileSync(path, "utf8");
    spec = JSON.parse(text);
  } catch (error) {
    return { problems: [`figure: can't read the spec as JSON (${shown(error.message)})`] };
  }
  const repeated = repeatedKeys(text);
  return repeated.length > 0 ? { problems: repeated } : { spec };
}

function main(argv) {
  if (argv.length === 0 || argv.some((a) => a.startsWith("--"))) {
    console.error(USAGE);
    return 2;
  }
  let failed = false;
  for (const path of argv) {
    const loaded = loadSpec(path);
    const problems = loaded.problems ?? checkSpec(loaded.spec);
    for (const p of problems) console.log(`${shown(path)}: ${p}`);
    failed ||= problems.length > 0;
  }
  return failed ? 1 : 0;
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
