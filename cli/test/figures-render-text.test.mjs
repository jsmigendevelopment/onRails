// #1116: render.mjs on long labels, labels in other scripts, emoji and markup characters, hidden characters, empty
// lists and extreme values.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { figures, project, readme, run, spec, svgOf, texts, viewBox } from "./figures-render-helpers.mjs";
import { checkSvg } from "../../.agents/skills/figures/scripts/check-svg.mjs";

test("AC-1116-4: WHEN a label is longer than its box THEN it wraps onto new lines, the box grows and no text leaves the viewBox", () => {
  const names = ["long-flow", "long-table", "long-stack", "long-bar"];
  const dir = project({ figures: Object.fromEntries(names.map((n) => [n, `specs/${n}.json`])), destinations: [readme(names)] }, names);
  const r = run(dir);
  assert.equal(r.code, 0, r.err);
  const long = spec("long-flow").nodes[0].label;
  const word = spec("long-flow").nodes[1].label;
  for (const name of names) {
    for (const mode of ["light", "dark"]) {
      const svg = svgOf(dir, name, mode);
      const [width, height] = viewBox(svg);
      const found = texts(svg);
      assert.ok(!found.some((t) => t.text === long || t.text.includes(word)), `${name}: long labels are split`);
      for (const t of found) {
        // A generous 0.55 em a character: a line that fits this can't reach past the edge at the estimate either.
        const ink = [...t.text].length * Number(svg.match(/font-size="([\d.]+)"/)[1]) * 0.55;
        const [left, right] = t.anchor === "end" ? [t.x - ink, t.x] : [t.x, t.x + ink];
        assert.ok(left >= 0 && right <= width && t.y > 0 && t.y <= height, `${name} ${mode}: "${t.text}" at ${t.x},${t.y} in ${width}x${height}`);
      }
      assert.deepEqual(checkSvg(join(dir, "docs/figures", `${name}-${mode}.svg`)), []);
    }
  }
  // The text is drawn at a larger size when the figure is wide (#1157), and every coordinate scales with it.
  const light = svgOf(dir, "long-flow", "light");
  const k = Number(light.match(/font-size="([\d.]+)"/)[1]) / 14;
  const rects = [...light.matchAll(/<rect x="([\d.]+)" y="[^"]+" width="([\d.]+)" height="([^"]+)"/g)]
    .filter((m) => Math.abs(m[1] - 16 * k) < 0.01 && m[2] > 100).map((m) => Number(m[3]));
  assert.ok(rects[0] > rects[2] && rects[1] > rects[2], `long nodes are taller than the one-line node: ${rects}`);
  const first = texts(svgOf(dir, "long-flow", "light")).filter((t) => Math.abs(t.x - 28 * k) < 0.01 && t.y < 200 * k).map((t) => t.text);
  assert.equal(first.join(" "), long, "the first node's lines rebuild its label");
});

test("Self-attack: labels in other scripts, emoji and markup characters render escaped and pass check-svg", () => {
  const dir = project({ figures: { unicode: "specs/unicode.json" }, destinations: [readme(["unicode"])] }, ["unicode"]);
  const r = run(dir);
  assert.equal(r.code, 0, r.err);
  const labels = [...spec("unicode").nodes, ...spec("unicode").edges].map((i) => i.label);
  for (const mode of ["light", "dark"]) {
    assert.deepEqual(checkSvg(join(dir, "docs/figures", `unicode-${mode}.svg`)), []);
    // A wrapped label's lines share an x, so each column's lines, joined, hold the whole label.
    const columns = Map.groupBy(texts(svgOf(dir, "unicode", mode)), (t) => t.x);
    const joined = [...columns.values()].map((list) => list.map((t) => t.text).join(" "));
    for (const label of labels) assert.ok(joined.some((j) => j.includes(label)), label);
  }
});

test("Self-attack: empty lists and extreme values render inside the viewBox", () => {
  const stack = { ...spec("stack"), layers: [] };
  const bar = { ...spec("bar"), bars: [{ id: "a", label: "Most", value: Number.MAX_VALUE }, { id: "b", label: "Least", value: -Number.MAX_VALUE }, { id: "c", label: "Tiny", value: Number.MIN_VALUE }] };
  const dir = project({ figures: { "app-layers": "specs/stack.json", "build-times": "specs/bar.json" }, destinations: [readme(["app-layers", "build-times"])] }, [], {});
  writeFileSync(join(dir, "specs/stack.json"), JSON.stringify(stack));
  writeFileSync(join(dir, "specs/bar.json"), JSON.stringify(bar));
  const r = run(dir);
  assert.equal(r.code, 0, r.err);
  for (const name of readdirSync(join(dir, "docs/figures"))) assert.deepEqual(checkSvg(join(dir, "docs/figures", name)), [], name);
});

test("Self-attack: hidden characters, an empty spec and a spec too big for one SVG are refused, and nothing is written", () => {
  const cp = String.fromCodePoint;
  const flow = spec("flow");
  const cases = {
    bidi: [{ ...flow, nodes: flow.nodes.map((n, i) => (i ? n : { ...n, label: `Write ${cp(0x202e)}egnahc` })) }, /nodes\[0\]\.label: a hidden or control character <U\+202E>/],
    control: [{ ...flow, alt: `Bell ${cp(7)}` }, /alt: a hidden or control character <U\+0007>/],
    empty: [{}, /missing "type"/],
    huge: [{ ...flow, start: "n0", nodes: Array.from({ length: 500 }, (_, i) => ({ id: `n${i}`, label: `Step ${i}` })), edges: Array.from({ length: 499 }, (_, i) => ({ id: `e${i}`, from: `n${i}`, to: `n${i + 1}`, label: "then" })) }, /over the 128 KiB limit; split the figure/],
  };
  for (const [name, [body, pattern]] of Object.entries(cases)) {
    const dir = project({ figures: { "review-loop": "specs/flow.json" }, destinations: [readme(["review-loop"])] }, []);
    writeFileSync(join(dir, "specs/flow.json"), JSON.stringify(body));
    const started = Date.now();
    const r = run(dir);
    assert.equal(r.code, 1, name);
    assert.match(r.err, pattern, name);
    assert.ok(Date.now() - started < 10000, `${name}: linear time`);
    assert.equal(existsSync(join(dir, "docs")), false, `${name}: nothing written`);
  }
});
