// #1157: render.mjs keeps every label at a readable size on a phone, and host.md says how.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES, REPO, project, readme, run, spec, svgOf, texts, viewBox } from "./figures-render-helpers.mjs";
import { COLUMN, FONT_SIZE, MIN_TEXT, measure } from "../../.agents/skills/figures/scripts/draw.mjs";

const samples = readdirSync(FIXTURES).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));

test("AC-1157-1: WHEN any sample figure is shown in a 320 px column THEN every label's rendered size is at least 11 px", () => {
  assert.deepEqual([MIN_TEXT, COLUMN], [11, 320], "the renderer's minimum is 11 px in a 320 px column");
  const all = ["bar", "flow", "long-bar", "long-flow", "long-stack", "long-table", "stack", "table", "unicode"];
  assert.deepEqual([...samples].sort(), all, "all nine sample figures are found, one of each type and the long and unicode ones");
  const ids = Object.fromEntries(samples.map((n) => [spec(n).id, `specs/${n}.json`]));
  const dir = project({ figures: ids, destinations: [readme(Object.keys(ids))] }, samples);
  const r = run(dir);
  assert.equal(r.code, 0, r.err);
  for (const name of Object.keys(ids)) {
    for (const mode of ["light", "dark"]) {
      const svg = svgOf(dir, name, mode);
      const size = Number(svg.match(/<svg [^>]*font-size="([\d.]+)"/)[1]);
      const [width] = viewBox(svg);
      assert.ok(texts(svg).length > 0, `${name}: has labels`);
      // No <text> sets its own font-size, so each label's size is the root's: size * column / viewBox width.
      assert.doesNotMatch(svg, /<text [^>]*font-size/, `${name}: labels take the root size`);
      const rendered = (size * COLUMN) / width;
      assert.ok(rendered >= MIN_TEXT, `${name} ${mode}: ${size} px in a ${width} px viewBox shows at ${rendered.toFixed(2)} px`);
    }
  }
});

test("AC-1157-2: WHEN host.md is read THEN it states the 11 px at 320 px minimum, how the renderer meets it and why", () => {
  const host = readFileSync(join(REPO, ".agents/skills/figures/references/host.md"), "utf8");
  assert.match(host, /## Text size/);
  assert.match(host, /11 px/);
  assert.match(host, /320 px/);
  assert.match(host, /font-size × 320 ÷ viewBox width/);
  assert.match(host, /larger text size/);
});

// A flow whose 188 px down-edge label fits on one line at 14 px, with three return lanes beside it (#1157 review).
const LANES = {
  type: "flow", id: "lane-cross", question: "Does a down-edge label stay clear of the return lanes?",
  alt: "A step goes on to the next, and three steps send work back to the start.", source: "A test fixture", start: "a",
  nodes: [["a", "Start"], ["b", "Check"], ["c", "Review"], ["d", "Done"]].map(([id, label]) => ({ id, label })),
  edges: [["a", "b", "goes on when it is ok"], ["b", "c", "passes"], ["c", "d", "approves"], ["b", "a", "fails"],
    ["c", "a", "asks for changes"], ["d", "a", "reopens"]].map(([from, to, label], i) => ({ id: `e${i}`, from, to, label })),
};

test("AC-1157-1: WHEN a wide flow is drawn at a larger text size THEN no label's box crosses a return lane", () => {
  const dir = project({ figures: { "lane-cross": "specs/lane-cross.json" }, destinations: [readme(["lane-cross"])] }, [],
    { "specs/lane-cross.json": JSON.stringify(LANES) });
  const r = run(dir);
  assert.equal(r.code, 0, r.err);
  const svg = svgOf(dir, "lane-cross", "light");
  const size = Number(svg.match(/<svg [^>]*font-size="([\d.]+)"/)[1]);
  // Each lane's vertical run: the second point of its polyline to the third.
  const lanes = [...svg.matchAll(/<polyline points="[^ ]+ ([\d.]+),([\d.]+) [\d.]+,([\d.]+) /g)]
    .map((m) => ({ x: Number(m[1]), top: Math.min(m[2], m[3]), bottom: Math.max(m[2], m[3]) }));
  assert.equal(lanes.length, 3, "three return lanes are drawn");
  for (const t of texts(svg)) {
    // measure() is never narrower than the fonts a figure may name; a label's box is its line's width at the drawn size.
    const [left, right] = [t.x, t.x + (measure(t.text) * size) / FONT_SIZE];
    for (const lane of lanes) {
      const crosses = left <= lane.x && lane.x <= right && t.y - size <= lane.bottom && t.y >= lane.top;
      assert.ok(!crosses, `"${t.text}" spans x ${left.toFixed(1)}-${right.toFixed(1)} at y ${t.y}, across the lane at x ${lane.x}`);
    }
  }
});
