// #1116, round 2 of review: text measured by the width table stays inside the viewBox, output claims follow links, a
// hard link at an output is replaced rather than written through, and lines, bars and fonts are checked in the tokens.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmp } from "./helpers.mjs";
import { NEUTRAL, figures, project, readme, run, svgOf, texts, viewBox } from "./figures-render-helpers.mjs";
import { checkSvg } from "../../.agents/skills/figures/scripts/check-svg.mjs";
import { FONT_SIZE, measure } from "../../.agents/skills/figures/scripts/draw.mjs";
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

test("AC-1116-4: WHEN labels are runs of the widest glyphs THEN, measured by the width table, every line ends inside the viewBox", () => {
  // Published Arial advances, in em: the table may be wider, never narrower.
  for (const [glyph, em] of [["W", 0.944], ["@", 1.015], ["m", 0.833], [AE, 1], [DASH, 1], [ZHE, 0.906]]) {
    assert.ok(measure(glyph) >= em * FONT_SIZE, `${glyph}: ${measure(glyph) / FONT_SIZE} em`);
  }
  const dir = project({ figures: Object.fromEntries(Object.keys(WIDEST).map((k) => [k, `specs/${k}.json`])), destinations: [readme(Object.keys(WIDEST))] }, []);
  for (const [name, body] of Object.entries(WIDEST)) writeFileSync(join(dir, "specs", `${name}.json`), JSON.stringify(body));
  const r = run(dir);
  assert.equal(r.code, 0, r.err);
  for (const name of Object.keys(WIDEST)) {
    for (const mode of ["light", "dark"]) {
      const svg = svgOf(dir, name, mode);
      const [width] = viewBox(svg);
      for (const t of texts(svg)) {
        const [left, right] = t.anchor === "end" ? [t.x - measure(t.text), t.x] : [t.x, t.x + measure(t.text)];
        assert.ok(left >= 0 && right <= width, `${name} ${mode}: "${t.text}" spans ${left} to ${right} in ${width}`);
      }
      assert.deepEqual(checkSvg(join(dir, "docs/figures", `${name}-${mode}.svg`)), []);
    }
  }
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
