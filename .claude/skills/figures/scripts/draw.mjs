// Lays out the four figure types for render.mjs (#1116) on fixed templates, with no layout library. A layout is
// { width, height, shapes, texts }: shapes paint with token roles ("@line"), and render.mjs resolves them per mode.
// Labels wrap by the width table in widths.mjs, which is never narrower than the fonts a figure may name.
import { readingOrder } from "./equivalent.mjs";
import { advance } from "./widths.mjs";

export const FONT_SIZE = 14;
const LINE = 20;
const PAD = 16;
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
// One drawn piece: a code point with the marks and joiners after it.
const PIECE = /[^\p{Mn}\p{Me}\u200C\u200D][\p{Mn}\p{Me}\u200C\u200D]*|[\p{Mn}\p{Me}\u200C\u200D]+/gu;

/** The width of a text at FONT_SIZE by the cautious table in widths.mjs, in px. Bold is in the table already. */
export function measure(text) {
  return advance(text) * FONT_SIZE;
}

/** A word's graphemes in order, each split into pieces when it alone is wider than max. */
function* breakable(word, max) {
  for (const { segment } of graphemes.segment(word)) {
    if (measure(segment) > max) yield* segment.match(PIECE);
    else yield segment;
  }
}

/** The text in lines no wider than max, broken at spaces, inside a word only when the word alone is wider, and inside
 * a grapheme only when the grapheme alone is. */
export function wrap(text, max) {
  const lines = [];
  const space = measure(" ");
  let [line, width] = ["", 0];
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const w = measure(word);
    if (line && width + space + w <= max) {
      [line, width] = [`${line} ${word}`, width + space + w];
      continue;
    }
    if (line) lines.push(line);
    [line, width] = w <= max ? [word, w] : ["", 0];
    if (w <= max) continue;
    for (const segment of breakable(word, max)) {
      const gw = measure(segment);
      if (line && width + gw > max) {
        lines.push(line);
        [line, width] = ["", 0];
      }
      [line, width] = [line + segment, width + gw];
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Text items, one per line, from the first baseline down. */
function lines(texts, list, x, y, style) {
  list.forEach((text, i) => texts.push({ x, y: y + i * LINE, text, ...style }));
}

const ink = (role = "text", bg = "background") => ({ ink: role, bg });
const arrowDown = (x, tip) => ({ name: "polygon", points: `${x - 5},${tip - 8} ${x + 5},${tip - 8} ${x},${tip}`, fill: "@line" });
const arrowLeft = (x, y) => ({ name: "polygon", points: `${x + 8},${y - 5} ${x + 8},${y + 5} ${x},${y}`, fill: "@line" });

const NODE_W = 240;
const LANE_GAP = 12;
const LABEL_W = 160;
// Edge labels run from beside the line to the start of the lanes.
const EDGE_W = 190;

/** Splits a flow's edges: the first edge from each row to the next is drawn straight down; the rest take a side lane. */
function flowEdges(spec, row) {
  const down = new Map();
  const lanes = [];
  for (const edge of spec.edges) {
    const from = row.get(edge.from);
    if (row.get(edge.to) === from + 1 && !down.has(from)) down.set(from, edge);
    else lanes.push(edge);
  }
  return { down, lanes };
}

/** Each node's ports: one slot per lane edge leaving (with its label lines) or arriving. */
function flowPorts(order, lanes) {
  const ports = new Map(order.map((id) => [id, []]));
  lanes.forEach((edge, lane) => {
    ports.get(edge.from).push({ lane, out: true, label: wrap(edge.label, LABEL_W) });
    ports.get(edge.to).push({ lane, out: false, label: [""] });
  });
  return ports;
}

/** A flow: one node per row in reading order, top to bottom; edges to the next row go straight down, the rest go
 * out the right side into a lane of their own and back in, labelled in a column right of the lanes. */
function flow(spec, top) {
  const order = readingOrder(spec);
  const row = new Map(order.map((id, i) => [id, i]));
  const labels = new Map(spec.nodes.map((n) => [n.id, n.label]));
  const { down, lanes } = flowEdges(spec, row);
  const ports = flowPorts(order, lanes);
  const [left, right] = [PAD, PAD + NODE_W];
  const laneX = (lane) => right + 16 + lane * LANE_GAP;
  const labelX = laneX(lanes.length) + 4;
  const [shapes, texts, at] = [[], [], new Map()];
  let y = top;
  order.forEach((id, i) => {
    const words = wrap(labels.get(id), NODE_W - 24);
    const slots = ports.get(id);
    const h = Math.max(words.length, slots.reduce((sum, p) => sum + p.label.length, 0)) * LINE + 16;
    shapes.push({ name: "rect", x: left, y, width: NODE_W, height: h, rx: 6, fill: "@surface", stroke: "@line", "stroke-width": 1.5 });
    lines(texts, words, left + 12, y + 22, ink("text", "surface"));
    let slotY = y + 8;
    for (const p of slots) {
      at.set(`${p.lane}${p.out ? ">" : "<"}`, slotY + 10);
      if (p.out) lines(texts, p.label, labelX, slotY + 15, ink("muted"));
      slotY += p.label.length * LINE;
    }
    y += h;
    if (i === order.length - 1) return;
    const edge = down.get(i);
    const label = edge ? wrap(edge.label, EDGE_W) : [];
    const gap = edge ? Math.max(36, label.length * LINE + 16) : 24;
    if (edge) {
      shapes.push({ name: "line", x1: left + 40, y1: y, x2: left + 40, y2: y + gap - 8, stroke: "@line", "stroke-width": 1.5 }, arrowDown(left + 40, y + gap));
      lines(texts, label, left + 52, y + 8 + FONT_SIZE, ink("muted"));
    }
    y += gap;
  });
  lanes.forEach((edge, lane) => {
    const [from, to, x] = [at.get(`${lane}>`), at.get(`${lane}<`), laneX(lane)];
    const back = row.get(edge.to) <= row.get(edge.from);
    const dash = back ? { "stroke-dasharray": "6 4" } : {};
    shapes.push({ name: "polyline", points: `${right},${from} ${x},${from} ${x},${to} ${right + 8},${to}`, fill: "none", stroke: "@line", "stroke-width": 1.5, ...dash }, arrowLeft(right, to));
  });
  return { width: lanes.length > 0 ? labelX + LABEL_W + PAD : right + PAD, height: y + PAD, shapes, texts };
}

const isNumber = (cell) => typeof cell === "number";

/** A table: a header row on the surface colour, then one row per item; numbers align right. */
function table(spec, top) {
  const grid = [spec.header, ...spec.rows.map((r) => r.cells)];
  const widths = spec.header.map((_, c) => Math.min(240, Math.max(72, Math.ceil(Math.max(...grid.map((r) => measure(String(r[c]))))) + 24)));
  const width = widths.reduce((a, b) => a + b, 0) + 2 * PAD;
  const [shapes, texts] = [[], []];
  let y = top;
  grid.forEach((cells, r) => {
    const head = r === 0;
    const wrapped = cells.map((cell, c) => wrap(String(cell), widths[c] - 24));
    const h = Math.max(...wrapped.map((w) => w.length)) * LINE + 12;
    if (head) shapes.push({ name: "rect", x: PAD, y, width: width - 2 * PAD, height: h, fill: "@surface" });
    let x = PAD;
    wrapped.forEach((list, c) => {
      const right = isNumber(cells[c]) && !head;
      const style = { ...ink("text", head ? "surface" : "background"), ...(right ? { anchor: "end" } : {}), ...(head ? { bold: true } : {}) };
      lines(texts, list, right ? x + widths[c] - 12 : x + 12, y + 6 + FONT_SIZE, style);
      x += widths[c];
    });
    y += h;
    shapes.push({ name: "line", x1: PAD, y1: y, x2: width - PAD, y2: y, stroke: "@line", "stroke-width": 1 });
  });
  return { width, height: y + PAD, shapes, texts };
}

const STACK_W = 400;

/** A stack: one box per layer, top first, with the layer's label in bold and its job under it. */
function stack(spec, top) {
  const [shapes, texts] = [[], []];
  let y = top;
  for (const layer of spec.layers) {
    const label = wrap(layer.label, STACK_W - 2 * PAD - 24);
    const job = wrap(layer.job, STACK_W - 2 * PAD - 24);
    const h = (label.length + job.length) * LINE + 16;
    shapes.push({ name: "rect", x: PAD, y, width: STACK_W - 2 * PAD, height: h, rx: 6, fill: "@surface", stroke: "@line", "stroke-width": 1.5 });
    lines(texts, label, PAD + 12, y + 8 + FONT_SIZE, { ...ink("text", "surface"), bold: true });
    lines(texts, job, PAD + 12, y + 8 + FONT_SIZE + label.length * LINE, ink("muted", "surface"));
    y += h + 8;
  }
  return { width: STACK_W, height: y - 8 + PAD, shapes, texts };
}

const BAR = { label: 130, x: PAD + 130 + 12, width: 180, value: 120 };

/** Rounds to two decimals, with no negative zero. */
const round = (n) => Math.round(n * 100) / 100 + 0;

/** A bar chart: one row per bar, a shared scale from zero, the value and unit in a column on the right. */
function bar(spec, top) {
  const values = spec.bars.map((b) => b.value);
  // Divided by the largest magnitude first, so values near the float limit can't overflow.
  const most = Math.max(0, ...values.map(Math.abs)) || 1;
  const [low, high] = [Math.min(0, ...values) / most, Math.max(0, ...values) / most];
  const span = high - low || 1;
  const xOf = (v) => round(BAR.x + ((v / most - low) / span) * BAR.width);
  const valueX = BAR.x + BAR.width + 10;
  const [shapes, texts] = [[], []];
  let y = top;
  for (const b of spec.bars) {
    const label = wrap(b.label, BAR.label);
    const value = wrap(`${b.value} ${b.unit ?? spec.unit}`, BAR.value);
    const h = Math.max(32, Math.max(label.length, value.length) * LINE + 12);
    const [x0, x1] = [xOf(0), xOf(b.value)];
    shapes.push({ name: "rect", x: Math.min(x0, x1), y: y + 6, width: round(Math.abs(x1 - x0)), height: 20, fill: "@accent" });
    lines(texts, label, PAD, y + 6 + FONT_SIZE, ink());
    lines(texts, value, valueX, y + 6 + FONT_SIZE, ink());
    y += h;
  }
  shapes.push({ name: "line", x1: xOf(0), y1: top, x2: xOf(0), y2: y, stroke: "@line", "stroke-width": 1 });
  return { width: valueX + BAR.value + PAD, height: y + PAD, shapes, texts };
}

const LAYOUTS = { flow, table, stack, bar };

/** The layout of a checked spec, with its title, if any, as a bold heading on top. */
export function layout(spec) {
  const draw = LAYOUTS[spec.type];
  if (spec.title === undefined) return draw(spec, PAD);
  const title = wrap(spec.title, draw(spec, PAD).width - 2 * PAD);
  const body = draw(spec, PAD + title.length * LINE + 12);
  lines(body.texts, title, PAD, PAD + FONT_SIZE, { ...ink(), bold: true });
  return body;
}
