// #1116: the blocks render.mjs prints for a README or a blog post, and --check, which fails on a stale, missing or
// unregistered SVG. Each test builds a small project in a temp folder and runs the script there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FOUR, figures, project, readme, run, spec, svgOf } from "./figures-render-helpers.mjs";
import { equivalent } from "../../.agents/skills/figures/scripts/equivalent.mjs";

test("AC-1116-9: WHEN --check runs THEN it exits 0 on a match, and 1 naming a stale, missing or unregistered SVG", () => {
  const dir = project({ figures: figures(), destinations: [readme(Object.keys(FOUR))] });
  assert.equal(run(dir).code, 0);
  const ok = run(dir, "--check");
  assert.equal(ok.code, 0, ok.err);
  assert.match(ok.out, /8 SVGs match/);
  const path = join(dir, "specs/flow.json");
  writeFileSync(path, readFileSync(path, "utf8").replace("Run the checks", "Run every check"));
  const before = svgOf(dir, "review-loop", "light");
  let r = run(dir, "--check");
  assert.equal(r.code, 1);
  assert.match(r.err, /stale docs\/figures\/review-loop-light\.svg/);
  assert.match(r.err, /stale docs\/figures\/review-loop-dark\.svg/);
  assert.equal(svgOf(dir, "review-loop", "light"), before, "--check writes nothing");
  assert.equal(run(dir).code, 0);
  rmSync(join(dir, "docs/figures/app-layers-dark.svg"));
  writeFileSync(join(dir, "docs/figures/old-figure-light.svg"), before);
  r = run(dir, "--check");
  assert.equal(r.code, 1);
  assert.match(r.err, /missing docs\/figures\/app-layers-dark\.svg/);
  assert.match(r.err, /orphan docs\/figures\/old-figure-light\.svg: belongs to no registered figure/);
  assert.doesNotMatch(r.err, /stale/);
  writeFileSync(join(dir, "docs/figures/app-layers-light.svg"), svgOf(dir, "app-layers", "light").split("\n").join("\r\n"));
  assert.match(run(dir, "--check").err, /stale docs\/figures\/app-layers-light\.svg: its line endings are CRLF/);
});

test("Self-attack: a base URL that could break out of the src attribute is refused", () => {
  for (const base of ['/x" onerror="alert(1)', "javascript:alert(1)", "//evil.example/x"]) {
    const dir = project({ figures: figures(["review-loop"]), destinations: [{ file: "post.md", kind: "blog", out: "out", base, uses: ["review-loop"] }] });
    const r = run(dir);
    assert.equal(r.code, 1, base);
    assert.match(r.err, /base must be a URL path/, base);
  }
});

test("AC-1116-10: WHEN a destination is a README THEN the block is a <picture> with a dark source, the light img, the alt and the text equivalent after it", () => {
  const dir = project({ figures: figures(["review-loop"]), destinations: [readme(["review-loop"], { file: "docs/guide/README.md", out: "assets/figures" })] });
  const r = run(dir);
  assert.equal(r.code, 0, r.err);
  const flow = spec("flow");
  const picture = [
    "<picture>",
    '  <source media="(prefers-color-scheme: dark)" srcset="../../assets/figures/review-loop-dark.svg">',
    `  <img src="../../assets/figures/review-loop-light.svg" alt="${flow.alt}">`,
    "</picture>",
  ].join("\n");
  assert.ok(r.out.includes(picture), r.out);
  assert.ok(r.out.indexOf(equivalent(flow)) > r.out.indexOf("</picture>"), "the text equivalent follows the picture");
  assert.ok(existsSync(join(dir, "assets/figures/review-loop-dark.svg")));
});

test("AC-1116-11: WHEN a destination is a blog post THEN the block is a <figure> with both images, or the light one and a theme class, and a <figcaption>", () => {
  const registry = { figures: figures(["review-loop"]), destinations: [{ file: "src/posts/post.md", kind: "blog", out: "public/figures", base: "/figures", uses: ["review-loop"] }] };
  const flow = spec("flow");
  const both = run(project(registry));
  assert.equal(both.code, 0, both.err);
  assert.ok(both.out.includes([
    "<figure>",
    `  <img class="figure-light" src="/figures/review-loop-light.svg" alt="${flow.alt}">`,
    `  <img class="figure-dark" src="/figures/review-loop-dark.svg" alt="${flow.alt}">`,
    `  <figcaption>${flow.title}</figcaption>`,
    "</figure>",
  ].join("\n")), both.out);
  const light = run(project(registry), "--blog-mode", "light");
  assert.equal(light.code, 0, light.err);
  assert.ok(light.out.includes(`<figure>\n  <img class="figure-themed" src="/figures/review-loop-light.svg" alt="${flow.alt}">\n  <figcaption>${flow.title}</figcaption>\n</figure>`), light.out);
  assert.doesNotMatch(light.out, /-dark\.svg/);
});
