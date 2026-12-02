// #1157: render.mjs keeps every label at a readable size on a phone, and host.md says how.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES, REPO, project, readme, run, spec, svgOf, texts, viewBox } from "./figures-render-helpers.mjs";

const COLUMN = 320;
const MIN_TEXT = 11;
const samples = readdirSync(FIXTURES).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));

test("AC-1157-1: WHEN any sample figure is shown in a 320 px column THEN every label's rendered size is at least 11 px", () => {
  assert.ok(samples.length >= 4, `the four sample figures are found: ${samples}`);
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
