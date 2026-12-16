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

// Box and column widths are on-screen widths at FONT_SIZE; a layout drawn at a larger text size (#1157) divides them by
// its scale k, so the wrapped lines fill the same room and the whole drawing is scaled by k after.
const NODE_W = 240;
const LANE_GAP = 12;
const LABEL_W = 160;
// A down-edge label starts 52 px into the node's column and wraps at the column's width less EDGE_ROOM, so it ends at
// most 2 px past the column's right edge: at least 14 px clear of the first lane, which starts 16 px past that edge.
// These sizes are at 14 px text and scale with the text size, as the whole layout does (#1548).
const EDGE_ROOM = 50;

/** A flow column's width in base px at scale k: its on-screen width px divided by k, so text drawn k times larger wraps
 * more, but never under what a label that fits in px needs on one line, so it keeps fitting. */
const column = (px, k, keep, labels, pad) => {
  const fits = !keep ? [] : labels.map((l) => Math.ceil(measure(l)) + pad).filter((w) => w <= px);
  return Math.max(px / k, ...fits);
};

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
function flowPorts(order, lanes, labelW) {
  const ports = new Map(order.map((id) => [id, []]));
  lanes.forEach((edge, lane) => {
    ports.get(edge.from).push({ lane, out: true, label: wrap(edge.label, labelW) });
    ports.get(edge.to).push({ lane, out: false, label: [""] });
  });
  return ports;
}

/** A flow: one node per row in reading order, top to bottom; edges to the next row go straight down, the rest go
 * out the right side into a lane of their own and back in, labelled in a column right of the lanes. */
function flow(spec, top, k, keep) {
  const order = readingOrder(spec);
  const row = new Map(order.map((id, i) => [id, i]));
  const labels = new Map(spec.nodes.map((n) => [n.id, n.label]));
  const { down, lanes } = flowEdges(spec, row);
  const downLabels = [...down.values()].map((e) => e.label);
  const nodeW = Math.max(column(NODE_W, k, keep, spec.nodes.map((n) => n.label), 24), column(NODE_W, k, keep, downLabels, EDGE_ROOM));
  const labelW = column(LABEL_W, k, keep, lanes.map((e) => e.label), 0);
  const edgeW = nodeW - EDGE_ROOM;
  const ports = flowPorts(order, lanes, labelW);
  const [left, right] = [PAD, PAD + nodeW];
  const laneX = (lane) => right + 16 + lane * LANE_GAP;
  const labelX = laneX(lanes.length) + 4;
  const [shapes, texts, at] = [[], [], new Map()];
  let y = top;
  order.forEach((id, i) => {
    const words = wrap(labels.get(id), nodeW - 24);
    const slots = ports.get(id);
    const h = Math.max(words.length, slots.reduce((sum, p) => sum + p.label.length, 0)) * LINE + 16;
    shapes.push({ name: "rect", x: left, y, width: nodeW, height: h, rx: 6, fill: "@surface", stroke: "@line", "stroke-width": 1.5 });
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
    const label = edge ? wrap(edge.label, edgeW) : [];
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
  return { width: lanes.length > 0 ? labelX + labelW + PAD : right + PAD, height: y + PAD, shapes, texts };
}

const isNumber = (cell) => typeof cell === "number";

/** A table: a header row on the surface colour, then one row per item; numbers align right. */
function table(spec, top, k) {
  const grid = [spec.header, ...spec.rows.map((r) => r.cells)];
  const widths = spec.header.map((_, c) => Math.min(240 / k, Math.max(72 / k, Math.ceil(Math.max(...grid.map((r) => measure(String(r[c]))))) + 24)));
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
function stack(spec, top, k) {
  const stackW = STACK_W / k;
  const [shapes, texts] = [[], []];
  let y = top;
  for (const layer of spec.layers) {
    const label = wrap(layer.label, stackW - 2 * PAD - 24);
    const job = wrap(layer.job, stackW - 2 * PAD - 24);
    const h = (label.length + job.length) * LINE + 16;
    shapes.push({ name: "rect", x: PAD, y, width: stackW - 2 * PAD, height: h, rx: 6, fill: "@surface", stroke: "@line", "stroke-width": 1.5 });
    lines(texts, label, PAD + 12, y + 8 + FONT_SIZE, { ...ink("text", "surface"), bold: true });
    lines(texts, job, PAD + 12, y + 8 + FONT_SIZE + label.length * LINE, ink("muted", "surface"));
    y += h + 8;
  }
  return { width: stackW, height: y - 8 + PAD, shapes, texts };
}

const BAR_PX = { label: 130, width: 180, value: 120 };

/** Rounds to two decimals, with no negative zero. */
const round = (n) => Math.round(n * 100) / 100 + 0;

/** A bar chart: one row per bar, a shared scale from zero, the value and unit in a column on the right. */
function bar(spec, top, k) {
  const BAR = { label: BAR_PX.label / k, x: PAD + BAR_PX.label / k + 12, width: BAR_PX.width / k, value: BAR_PX.value / k };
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

// The smallest text a figure may show, on screen, in a column COLUMN px wide (#1157): 11 px at 320 px.
export const MIN_TEXT = 11;
export const COLUMN = 320;
const MAX_SIZE = 32;

/** The layout of a checked spec at a text size of k times FONT_SIZE, with its title, if any, as a bold heading on top. */
function draw(spec, k, keep) {
  const make = LAYOUTS[spec.type];
  if (spec.title === undefined) return make(spec, PAD, k, keep);
  const title = wrap(spec.title, make(spec, PAD, k, keep).width - 2 * PAD);
  const body = make(spec, PAD + title.length * LINE + 12, k, keep);
  lines(body.texts, title, PAD, PAD + FONT_SIZE, { ...ink(), bold: true });
  return body;
}

const scaleList = (points, k) => points.split(" ").map((p) => p.split(",").map((n) => Number(n) * k).join(",")).join(" ");
const SCALED = new Set(["x", "y", "width", "height", "rx", "x1", "y1", "x2", "y2"]);

/** A layout drawn at k times the base size, every coordinate scaled by k; line widths and dashes stay as they are. */
function scaled(layout, k) {
  if (k === 1) return layout;
  const shape = (s) => Object.fromEntries(Object.entries(s).map(([name, v]) =>
    [name, SCALED.has(name) ? v * k : name === "points" ? scaleList(v, k) : v]));
  return {
    width: layout.width * k,
    height: layout.height * k,
    shapes: layout.shapes.map(shape),
    texts: layout.texts.map((t) => ({ ...t, x: t.x * k, y: t.y * k })),
  };
}

/** The layout at the smallest whole text size, from FONT_SIZE up to MAX_SIZE, that shows at least MIN_TEXT px in a COLUMN
 * px column: size * COLUMN / width >= MIN_TEXT, or null when none does. */
function fitted(spec, keep) {
  for (let size = FONT_SIZE; size <= MAX_SIZE; size += 1) {
    const k = size / FONT_SIZE;
    const found = scaled(draw(spec, k, keep), k);
    if ((size * COLUMN) / found.width >= MIN_TEXT) return { ...found, size };
  }
  return null;
}

/** The layout of a checked spec at the smallest text size that meets the minimum. Most boxes keep their on-screen
 * width, so the text wraps onto more lines; a table column sized to its text grows with it, and a flow first keeps any
 * label that fit on one line whole, and gives that up only when it can't reach the minimum otherwise. A figure that can't reach it at MAX_SIZE is drawn
 * at MAX_SIZE. Returns { width, height, shapes, texts, size }. */
export function layout(spec) {
  return fitted(spec, true) ?? fitted(spec, false) ?? { ...scaled(draw(spec, MAX_SIZE / FONT_SIZE, false), MAX_SIZE / FONT_SIZE), size: MAX_SIZE };
}
