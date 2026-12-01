// #1116: render.mjs on labels in other scripts, emoji and markup characters, and on empty lists and extreme values.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { figures, project, readme, run, spec, svgOf, texts } from "./figures-render-helpers.mjs";
import { checkSvg } from "../../.agents/skills/figures/scripts/check-svg.mjs";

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
