// #1116, rounds 2 and 3 of review: text measured by the width table, code point by code point, stays inside the
// viewBox, output claims follow links, writes replace hard links and change all SVGs or none, and lines, bars and
// fonts are checked in the tokens.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmp } from "./helpers.mjs";
import { NEUTRAL, figures, project, readme, run, spec, svgOf, texts, viewBox } from "./figures-render-helpers.mjs";
import { checkSvg } from "../../.agents/skills/figures/scripts/check-svg.mjs";
import { FONT_SIZE, layout, measure } from "../../.agents/skills/figures/scripts/draw.mjs";
import { contrast } from "../../.agents/skills/figures/scripts/svg-values.mjs";

const [ZHE, DASH, AE] = [0x416, 0x2014, 0xc6].map((c) => String.fromCodePoint(c));
const base = (type, id) => ({ type, id, question: "Do the widest glyphs stay inside?", alt: "Every label wraps inside the figure.", source: "A test" });
// The review's inputs: runs of Arial's widest glyphs in a flow node, an edge, a title, a stack layer, a table and a bar.
const WIDEST = {
  flow: {
    ...base("flow", "flow"), title: "W".repeat(40), start: "a",
    nodes: [{ id: "a", label: "W".repeat(19) }, { id: "b", label: "@".repeat(19) }, { id: "c", label: ZHE.repeat(24) }, { id: "d", label: DASH.repeat(20) }],
    edges: [
      { id: "e1", from: "a", to: "b", label: "W".repeat(19) }, { id: "e2", from: "b", to: "c", label: "@".repeat(19) },
      { id: "e3", from: "c", to: "d", label: DASH.repeat(20) }, { id: "e4", from: "d", to: "a", label: "W".repeat(30) },
    ],
  },
  stack: { ...base("stack", "stack"), title: "W".repeat(40), layers: [{ id: "l", label: "W".repeat(30), job: "@".repeat(30) }] },
  table: { ...base("table", "table"), header: ["W".repeat(30), "Count"], rows: [{ id: "r", cells: [ZHE.repeat(30), 88888888888888] }] },
  bar: { ...base("bar", "bar"), unit: "W".repeat(20), bars: [{ id: "a", label: "W".repeat(20), value: -888888888 }, { id: "b", label: AE.repeat(20), value: 5 }] },
};

/** Renders each spec into a temp project and checks, by the width table, that every text line ends inside the viewBox
 * and that check-svg.mjs passes; returns the project folder. */
function renderInside(specs) {
  const dir = project({ figures: Object.fromEntries(Object.keys(specs).map((k) => [k, `specs/${k}.json`])), destinations: [readme(Object.keys(specs))] }, []);
  for (const [name, body] of Object.entries(specs)) writeFileSync(join(dir, "specs", `${name}.json`), JSON.stringify(body));
  const r = run(dir);
  assert.equal(r.code, 0, r.err);
  for (const name of Object.keys(specs)) {
    for (const mode of ["light", "dark"]) {
      const svg = svgOf(dir, name, mode);
      const [width] = viewBox(svg);
      // A wide figure draws its text larger (#1157): each line is measured at the root's font-size, not at FONT_SIZE.
      const scale = Number(svg.match(/<svg [^>]*font-size="([\d.]+)"/)[1]) / FONT_SIZE;
      for (const t of texts(svg)) {
        const w = measure(t.text) * scale;
        const [left, right] = t.anchor === "end" ? [t.x - w, t.x] : [t.x, t.x + w];
        assert.ok(left >= 0 && right <= width, `${name} ${mode}: "${t.text}" spans ${left} to ${right} in ${width}`);
      }
      assert.deepEqual(checkSvg(join(dir, "docs/figures", `${name}-${mode}.svg`)), []);
    }
  }
  return dir;
}

test("AC-1116-4: WHEN labels are runs of the widest glyphs THEN, measured by the width table, every line ends inside the viewBox", () => {
  // Published Arial advances, in em: the table may be wider, never narrower.
  for (const [glyph, em] of [["W", 0.944], ["@", 1.015], ["m", 0.833], [AE, 1], [DASH, 1], [ZHE, 0.906]]) {
    assert.ok(measure(glyph) >= em * FONT_SIZE, `${glyph}: ${measure(glyph) / FONT_SIZE} em`);
  }
  renderInside(WIDEST);
});

test("AC-1116-4: WHEN one grapheme draws many glyphs THEN it counts each code point, wraps, and every line ends inside the viewBox", () => {
  const cp = (...points) => String.fromCodePoint(...points);
  const labels = [
    cp(0x1f680) + (cp(0x200d) + cp(0x1f680)).repeat(19), // 20 rockets joined by ZWJ: no such emoji, so 20 glyphs
    cp(0x1f44d) + cp(0x1f3fd).repeat(20), // a thumb, then 20 skin-tone swatches
    cp(0x1100) + cp(0x1161).repeat(30), // Hangul jamo
    cp(0xe01) + cp(0xe33).repeat(40), // Thai sara am
  ];
  for (const label of labels) assert.ok(measure(label) >= ([...label].length / 2) * FONT_SIZE, `${label}: ${measure(label)}`);
  assert.ok(measure(cp(0x301)) >= FONT_SIZE && measure(`a${cp(0x301)}`) === measure("a"), "a mark with no base draws on a dotted circle");
  const nodes = labels.map((label, i) => ({ id: `n${i}`, label }));
  const edges = nodes.slice(1).map((n, i) => ({ id: `e${i}`, from: `n${i}`, to: n.id, label: "then" }));
  const dir = renderInside({ flow: { ...base("flow", "flow"), start: "n0", nodes, edges } });
  const lines = texts(svgOf(dir, "flow", "light")).filter((t) => t.x === 28).map((t) => t.text);
  for (const label of labels) {
    const own = lines.filter((l) => label.includes(l));
    assert.ok(own.length > 1 && own.join("") === label, `${label}: wraps into ${own.length} lines and loses nothing`);
  }
});

test("AC-1116-4: WHEN sans-serif falls back to DejaVu Sans THEN its widest letters and digits stay inside the viewBox", () => {
  // DejaVu Sans and DejaVu Sans Bold advances, in em: the table may be wider, never narrower.
  for (const [glyph, em] of [["a", 0.675], ["0", 0.696], ["W", 1.104], ["m", 1.042]]) assert.ok(measure(glyph) >= em * FONT_SIZE, glyph);
  renderInside({
    stack: { ...base("stack", "stack"), title: "a".repeat(40), layers: [{ id: "a", label: "a".repeat(44), job: "0".repeat(42) }, { id: "z", label: "0".repeat(42), job: "x" }] },
    flow: { ...base("flow", "flow"), title: "a".repeat(40), start: "a", nodes: [{ id: "a", label: "0".repeat(42) }], edges: [] },
  });
});

test("Self-attack: WHEN one output can't be written (a folder in its place) THEN no SVG changes, no temp is left, and one plain line says why", () => {
  const dir = project({ figures: figures(["review-loop"]), destinations: [readme(["review-loop"])] });
  assert.equal(run(dir).code, 0);
  const before = svgOf(dir, "review-loop", "light");
  rmSync(join(dir, "docs/figures/review-loop-dark.svg"));
  mkdirSync(join(dir, "docs/figures/review-loop-dark.svg"));
  writeFileSync(join(dir, "specs/flow.json"), readFileSync(join(dir, "specs/flow.json"), "utf8").replace("Run the checks", "Run every check"));
  const r = run(dir);
  assert.equal(r.code, 1);
  assert.deepEqual(r.err.trim().split("\n"), ["docs/figures/review-loop-dark.svg: can't write it (EISDIR); no SVG was changed"]);
  assert.equal(svgOf(dir, "review-loop", "light"), before);
  assert.deepEqual(readdirSync(join(dir, "docs/figures")).sort(), ["review-loop-dark.svg", "review-loop-light.svg"]);
});

test("AC-1116-7: WHEN two out folders are one folder through a link THEN it exits 1 naming both destinations, and writes nothing", () => {
  const dir = project({
    figures: figures(["review-loop"]),
    destinations: [readme(["review-loop"], { out: "a" }), { file: "blog/post.md", kind: "blog", out: "b", uses: ["review-loop"], tokens: "own.json" }],
  }, undefined, { "own.json": readFileSync(NEUTRAL, "utf8").replace('"accent": "#2f6fd0"', '"accent": "#2a62b8"') });
  mkdirSync(join(dir, "a"));
  symlinkSync(join(dir, "a"), join(dir, "b"), "junction");
  const r = run(dir);
  assert.equal(r.code, 1);
  assert.match(r.err, /review-loop-light\.svg: written by figure review-loop for README\.md and by figure review-loop for blog\/post\.md/);
  assert.deepEqual(readdirSync(join(dir, "a")), []);
});

test("Self-attack: WHEN an output is a hard link to a file outside the project THEN the link is replaced and the outside file is untouched", () => {
  const outside = join(tmp("onrails-outside-"), "keep.txt");
  writeFileSync(outside, "outside");
  const dir = project({ figures: figures(["review-loop"]), destinations: [readme(["review-loop"])] });
  mkdirSync(join(dir, "docs/figures"), { recursive: true });
  linkSync(outside, join(dir, "docs/figures/review-loop-light.svg"));
  const r = run(dir);
  assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(outside, "utf8"), "outside");
  assert.match(svgOf(dir, "review-loop", "light"), /^<svg /);
  assert.deepEqual(readdirSync(join(dir, "docs/figures")).sort(), ["review-loop-dark.svg", "review-loop-light.svg"], "no temp file left");
});

test("AC-1116-5: WHEN line or accent is below 3:1 on the background, or a font has no widths THEN it exits 1 naming it, and writes nothing", () => {
  const tokens = JSON.parse(readFileSync(NEUTRAL, "utf8"));
  const cases = [
    [(t) => (t.light.line = "#fefefe"), /light\.line on light\.background: 1\.\d\d:1, below 3:1/],
    [(t) => (t.dark.accent = "#202428"), /dark\.accent on dark\.background: 1\.\d\d:1, below 3:1/],
    [(t) => (t["font-family"] = "Comic Sans MS, sans-serif"), /font-family: "Comic Sans MS" isn't a font the width table covers/],
    [(t) => (t["font-family"] = "sans-serif"), /font-family: "sans-serif" isn't a font the width table covers/],
  ];
  for (const [change, pattern] of cases) {
    const bad = structuredClone(tokens);
    change(bad);
    const dir = project({ figures: figures(["review-loop"]), tokens: "tokens.json", destinations: [readme(["review-loop"])] }, undefined, { "tokens.json": JSON.stringify(bad) });
    const r = run(dir);
    assert.equal(r.code, 1, String(pattern));
    assert.match(r.err, pattern);
    assert.equal(existsSync(join(dir, "docs")), false);
  }
});

test("AC-1116-6: WHEN the kit's neutral token file is used THEN line and accent reach 3:1 on the background in both modes", () => {
  const tokens = JSON.parse(readFileSync(NEUTRAL, "utf8"));
  for (const mode of ["light", "dark"]) {
    for (const role of ["line", "accent"]) {
      const ratio = contrast(tokens[mode][role], tokens[mode].background);
      assert.ok(ratio >= 3, `${mode}: ${role} is ${ratio.toFixed(2)}:1`);
    }
  }
});

// #1548 (from #1377 and #1381, PR #1372's reviews): each start-anchored label ends inside its own box or column at the
// size layout() draws it, which render.mjs writes. Sizes in draw.mjs are on screen at 14 px text and scale with it.
const LONG_UNIT = { ...base("bar", "bar"), unit: "requests answered per second per worker on average", bars: [{ id: "a", label: "Cold start", value: 120 }, { id: "b", label: "Warm", value: 9 }] };

/** Each start-anchored label that ends past the right edge of its own box or column, as "type: text ends at x past y". */
function overruns(input) {
  const l = layout(input);
  const k = l.size / FONT_SIZE;
  const page = l.width - 16 * k;
  const boxes = l.shapes.filter((s) => s.name === "rect" && s.stroke === "@line");
  const box = (t) => boxes.find((r) => t.x >= r.x && t.x <= r.x + r.width && t.y >= r.y && t.y <= r.y + r.height);
  const at = (t, x) => Math.abs(t.x - x) < 1e-6;
  // A table's columns start 12 px before each header cell; the title alone sits at the page's padding.
  const starts = [...new Set(l.texts.filter((t) => t.bold && !at(t, 16 * k)).map((t) => t.x))].sort((a, b) => a - b);
  const column = (t) => { const c = starts.findIndex((x) => at(t, x)); return c < 0 ? -Infinity : c + 1 < starts.length ? starts[c + 1] - 12 * k : page; };
  const own = {
    // A down-edge label starts 52 px in and may end 2 px past the node column (host.md, "Text size").
    flow: (t) => box(t) ? box(t).x + box(t).width : at(t, (16 + 52) * k) ? boxes[0].x + boxes[0].width + 2 * k : page,
    stack: (t) => box(t) ? box(t).x + box(t).width : page,
    // The label column is 130 px on screen; the value column ends at the page's padding.
    bar: (t) => !t.bold && at(t, 16 * k) ? 16 * k + 130 : page,
    table: (t) => at(t, 16 * k) ? page : column(t),
  }[input.type];
  return l.texts.filter((t) => t.anchor !== "end").map((t) => [t, t.x + measure(t.text) * k, own(t)])
    .filter(([, end, right]) => end > right + 1e-6).map(([t, end, right]) => `${input.type}: "${t.text}" ends at ${end} past ${right}`);
}

const SAMPLES = ["flow", "table", "stack", "bar", "long-flow", "long-table", "long-stack", "long-bar", "unicode"];

test("AC-1548-3: WHEN any sample figure, or a stack drawn above 14 px, is rendered THEN every label ends inside its own box or column", () => {
  for (const name of SAMPLES) assert.deepEqual(overruns(spec(name)), [], name);
  for (const [name, input] of Object.entries(WIDEST)) assert.deepEqual(overruns(input), [], name);
  // A stack is 400 px wide, which shows 14 px text at 11.2 px in a 320 px column, so layout() never draws one larger.
  // If that changes, the check above already covers it at the new size.
  for (const name of ["stack", "long-stack"]) assert.equal(layout(spec(name)).size, FONT_SIZE, name);
  assert.ok(["flow", "table", "bar"].every((name) => layout(spec(name)).size > FONT_SIZE), "the other samples are drawn above 14 px");
});

test("AC-1548-1: WHEN a bar's unit is long and many words THEN each value line ends inside the value column", () => {
  const l = layout(LONG_UNIT);
  const values = l.texts.filter((t) => t.x > l.width / 2);
  assert.ok(values.length >= 4, `the unit wraps: ${values.map((t) => t.text).join(" | ")}`);
  assert.deepEqual(overruns(LONG_UNIT), []);
  renderInside({ bar: LONG_UNIT });
});

test("AC-1548-2: WHEN host.md \"Text size\" and the EDGE_ROOM comment are read THEN both say the sizes are at 14 px text and scale with it", () => {
  const host = readFileSync(new URL("../../.agents/skills/figures/references/host.md", import.meta.url), "utf8");
  const section = host.slice(host.indexOf("## Text size"), host.indexOf("\n## ", host.indexOf("## Text size") + 1));
  assert.match(section, /52 px[^.]*\. These sizes are at 14 px text and scale with the text size\./);
  const draw = readFileSync(new URL("../../.agents/skills/figures/scripts/draw.mjs", import.meta.url), "utf8");
  const comment = draw.slice(0, draw.indexOf("const EDGE_ROOM")).split("\n").slice(-4).join("\n");
  assert.match(comment, /52 px/);
  assert.match(comment, /at 14 px text and scale with the text size/);
});
