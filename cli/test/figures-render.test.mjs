// #1116: render.mjs draws each registered figure spec as a light and a dark SVG from a token file, prints the block a
// README or blog post pastes, and with --check fails on stale output. Each test builds a small project in a temp
// folder from the specs in fixtures/figures/ and runs the script there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { checkSvg } from "../../.agents/skills/figures/scripts/check-svg.mjs";
import { equivalent } from "../../.agents/skills/figures/scripts/equivalent.mjs";
import { contrast } from "../../.agents/skills/figures/scripts/svg-values.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, ".agents/skills/figures/scripts/render.mjs");
const NEUTRAL = join(REPO, ".agents/skills/figures/tokens/neutral.json");
const FIXTURES = fileURLToPath(new URL("./fixtures/figures/", import.meta.url));
const FOUR = { "review-loop": "flow", "check-commands": "table", "app-layers": "stack", "build-times": "bar" };
const spec = (name) => JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));

/** A temp project with the named fixture specs in specs/ and a registry; returns its folder. */
function project(registry, specs = Object.values(FOUR), extra = {}) {
  const dir = tmp("onrails-figures-");
  mkdirSync(join(dir, "specs"));
  for (const name of specs) copyFileSync(join(FIXTURES, `${name}.json`), join(dir, "specs", `${name}.json`));
  for (const [path, text] of Object.entries(extra)) writeFileSync(join(dir, path), text);
  writeFileSync(join(dir, "figures.json"), JSON.stringify(registry));
  return dir;
}

const readme = (uses, more = {}) => ({ file: "README.md", kind: "readme", out: "docs/figures", uses, ...more });
const figures = (ids = Object.keys(FOUR)) => Object.fromEntries(ids.map((id) => [id, `specs/${FOUR[id] ?? id}.json`]));
const run = (dir, ...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, "--registry", "figures.json", ...args], { cwd: dir, encoding: "utf8", env: safeEnv() });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const fromXml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Every <text> in an SVG, in document order, as { x, y, anchor, text }. */
function texts(svg) {
  return [...svg.matchAll(/<text x="([^"]+)" y="([^"]+)"([^>]*)>([^<]*)<\/text>/g)]
    .map((m) => ({ x: Number(m[1]), y: Number(m[2]), anchor: /text-anchor="end"/.test(m[3]) ? "end" : "start", text: fromXml(m[4]) }));
}
const viewBox = (svg) => svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).slice(1).map(Number);
const svgOf = (dir, id, mode, out = "docs/figures") => readFileSync(join(dir, out, `${id}-${mode}.svg`), "utf8");

test("AC-1116-1: WHEN a valid flow, table, stack or bar spec renders THEN two SVGs are written, and each passes check-svg.mjs with no finding", () => {
  const dir = project({ figures: figures(), destinations: [readme(Object.keys(FOUR))] });
  const r = run(dir);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(readdirSync(join(dir, "docs/figures")).sort(), Object.keys(FOUR).flatMap((id) => [`${id}-dark.svg`, `${id}-light.svg`]).sort());
  for (const name of readdirSync(join(dir, "docs/figures"))) assert.deepEqual(checkSvg(join(dir, "docs/figures", name)), [], name);
});

test("AC-1116-2: WHEN the same spec and token file render twice THEN the output bytes are identical", () => {
  const registry = { figures: figures(), destinations: [readme(Object.keys(FOUR))] };
  const [a, b] = [project(registry), project(registry)];
  assert.equal(run(a).code, 0);
  const first = Object.fromEntries(readdirSync(join(a, "docs/figures")).map((n) => [n, readFileSync(join(a, "docs/figures", n))]));
  assert.equal(run(a).code, 0);
  assert.equal(run(b).code, 0);
  for (const [name, bytes] of Object.entries(first)) {
    assert.ok(bytes.equals(readFileSync(join(a, "docs/figures", name))), `${name}: same project`);
    assert.ok(bytes.equals(readFileSync(join(b, "docs/figures", name))), `${name}: another project`);
    assert.doesNotMatch(bytes.toString("utf8"), /\d{4}-\d\d-\d\d|\r/, `${name}: no date and no CR`);
  }
});

test("AC-1116-3: WHEN a flow has a branch and a labelled return edge THEN every label appears exactly once as <text>, in reading order", () => {
  const flow = spec("flow");
  assert.ok(flow.edges.some((e) => e.from === "check" && e.to === "write"), "the fixture has a return edge");
  const dir = project({ figures: figures(["review-loop"]), destinations: [readme(["review-loop"])] });
  assert.equal(run(dir).code, 0);
  for (const mode of ["light", "dark"]) {
    const found = texts(svgOf(dir, "review-loop", mode));
    for (const label of [...flow.nodes, ...flow.edges].map((i) => i.label)) {
      assert.equal(found.filter((t) => t.text === label).length, 1, `${mode}: "${label}"`);
    }
    const sorted = [...found].sort((p, q) => p.y - q.y || p.x - q.x);
    assert.deepEqual(found, sorted, `${mode}: top to bottom, then left to right`);
    const nodes = ["Write the change", "Run the checks", "Review the diff", "Merge"].map((l) => found.find((t) => t.text === l).y);
    assert.deepEqual(nodes, [...nodes].sort((p, q) => p - q), `${mode}: the steps in order`);
  }
});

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
        const ink = [...t.text].length * 14 * 0.55;
        const [left, right] = t.anchor === "end" ? [t.x - ink, t.x] : [t.x, t.x + ink];
        assert.ok(left >= 0 && right <= width && t.y > 0 && t.y <= height, `${name} ${mode}: "${t.text}" at ${t.x},${t.y} in ${width}x${height}`);
      }
      assert.deepEqual(checkSvg(join(dir, "docs/figures", `${name}-${mode}.svg`)), []);
    }
  }
  const rects = [...svgOf(dir, "long-flow", "light").matchAll(/<rect x="16" y="[^"]+" width="240" height="([^"]+)"/g)].map((m) => Number(m[1]));
  assert.ok(rects[0] > rects[2] && rects[1] > rects[2], `long nodes are taller than the one-line node: ${rects}`);
  const first = texts(svgOf(dir, "long-flow", "light")).filter((t) => t.x === 28 && t.y < 200).map((t) => t.text);
  assert.equal(first.join(" "), long, "the first node's lines rebuild its label");
});

test("AC-1116-5: WHEN the token file lacks a colour or a colour isn't six-digit hex THEN it exits 1 naming the key and mode, and writes nothing", () => {
  const tokens = JSON.parse(readFileSync(NEUTRAL, "utf8"));
  const cases = [
    [(t) => delete t.dark.surface, /dark\.surface: missing/],
    [(t) => (t.light.text = "#fff"), /light\.text: "#fff" must be a six-digit hex colour/],
    [(t) => (t.dark.accent = "rgb(0, 0, 0)"), /dark\.accent: "rgb\(0, 0, 0\)" must be a six-digit hex colour/],
    [(t) => delete t.light, /light: missing/],
  ];
  for (const [change, pattern] of cases) {
    const bad = structuredClone(tokens);
    change(bad);
    const dir = project({ figures: figures(), tokens: "tokens.json", destinations: [readme(Object.keys(FOUR))] }, undefined, { "tokens.json": JSON.stringify(bad) });
    const r = run(dir);
    assert.equal(r.code, 1, String(pattern));
    assert.match(r.err, pattern);
    assert.equal(existsSync(join(dir, "docs")), false, `${pattern}: nothing written`);
  }
});

test("AC-1116-6: WHEN the kit's neutral token file is used THEN every text and background pair in both modes passes 4.5:1", () => {
  const tokens = JSON.parse(readFileSync(NEUTRAL, "utf8"));
  for (const mode of ["light", "dark"]) {
    for (const ink of ["text", "muted"]) {
      for (const bg of ["background", "surface"]) {
        const ratio = contrast(tokens[mode][ink], tokens[mode][bg]);
        assert.ok(ratio >= 4.5, `${mode}: ${ink} on ${bg} is ${ratio.toFixed(2)}:1`);
      }
    }
  }
  const dir = project({ figures: figures(), destinations: [readme(Object.keys(FOUR))] });
  assert.equal(run(dir).code, 0);
  for (const name of readdirSync(join(dir, "docs/figures"))) {
    const svg = readFileSync(join(dir, "docs/figures", name), "utf8");
    for (const m of svg.matchAll(/<text [^>]*fill="(#[0-9a-f]{6})" data-background="(#[0-9a-f]{6})"/g)) assert.ok(contrast(m[1], m[2]) >= 4.5, `${name}: ${m[1]} on ${m[2]}`);
  }
});

test("AC-1116-7: WHEN the registry names an unknown ID, an ID twice for one destination, or two figures write one path THEN it exits 1 naming each", () => {
  const dir = project({
    figures: figures(["review-loop", "build-times"]),
    destinations: [
      readme(["review-loop", "nope", "build-times", "review-loop"]),
      { file: "blog/post.md", kind: "blog", out: "docs/figures", uses: ["review-loop"], tokens: "own.json" },
    ],
  }, undefined, { "own.json": readFileSync(NEUTRAL, "utf8") });
  const r = run(dir);
  assert.equal(r.code, 1);
  assert.match(r.err, /destination README\.md: unknown figure "nope"/);
  assert.match(r.err, /destination README\.md: figure "review-loop" is listed twice/);
  assert.match(r.err, /docs\/figures\/review-loop-light\.svg: written by figure review-loop for README\.md and by figure review-loop for blog\/post\.md/);
  assert.match(r.err, /docs\/figures\/review-loop-dark\.svg: written by/);
  assert.equal(existsSync(join(dir, "docs")), false);
});

test("AC-1116-8: WHEN an output path resolves outside the project folder THEN it is refused", (t) => {
  const outside = tmp("onrails-outside-");
  for (const out of ["../escape", outside]) {
    const dir = project({ figures: figures(["review-loop"]), destinations: [readme(["review-loop"], { out })] });
    const r = run(dir);
    assert.equal(r.code, 1, out);
    assert.match(r.err, /out ".*" is outside the project folder/);
  }
  const specOutside = project({ figures: { "review-loop": "../flow.json" }, destinations: [readme(["review-loop"])] });
  assert.match(run(specOutside).err, /figure review-loop: "\.\.\/flow\.json" is outside the project folder/);
  // A folder link inside the project that points outside it: a junction on Windows needs no admin rights.
  const linked = project({ figures: figures(["review-loop"]), destinations: [readme(["review-loop"], { out: "linked/figures" })] });
  symlinkSync(outside, join(linked, "linked"), "junction");
  const r = run(linked);
  assert.equal(r.code, 1);
  assert.match(r.err, /out "linked\/figures" is outside the project folder/);
  const file = project({ figures: figures(["review-loop"]), destinations: [readme(["review-loop"])] });
  mkdirSync(join(file, "docs/figures"), { recursive: true });
  try {
    symlinkSync(join(outside, "target.svg"), join(file, "docs/figures/review-loop-light.svg"), "file");
  } catch (error) {
    if (error.code !== "EPERM") throw error;
    return t.diagnostic("file links need admin rights here; the folder link above covers the path check");
  }
  const s = run(file);
  assert.equal(s.code, 1);
  assert.match(s.err, /review-loop-light\.svg: a link that leads outside the project folder/);
  assert.deepEqual(readdirSync(outside), []);
});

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
