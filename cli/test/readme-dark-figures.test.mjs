// The owner wants the README figures shown in their dark versions everywhere, npm included (#956).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "../../scripts/npm-readme.mjs";

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");
const FIGURES = ["banner", "how-it-works", "tracer-bullet-pyramid", "cheat-sheet"];
const RAW = "https://raw.githubusercontent.com/jsmigendevelopment/onRails/main/";
const PAGES = [
  { file: "README.md", prefix: "" },
  { file: "cli/README.md", prefix: RAW },
];
const withoutComments = (text) => text.replace(/<!--[\s\S]*?-->/g, "");

function assertDarkFigures(markdown, { file, prefix }) {
  const text = withoutComments(markdown);
  const shown = [...text.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1]);
  for (const figure of FIGURES) {
    const dark = `${prefix}assets/${figure}-dark.svg`;
    assert.equal(shown.filter((src) => src === dark).length, 1, `${file}: ${figure} is shown once, as ${dark}`);
    // Any other mention of the figure, in any syntax, would be a light or second copy.
    const mentions = text.match(new RegExp(`assets/${figure}(-dark)?\\.svg`, "g")) ?? [];
    assert.deepEqual(mentions, [`assets/${figure}-dark.svg`], `${file}: ${figure} is named once, dark`);
  }
  assert.doesNotMatch(text, /<picture\b|<source\b|\bsrcset=|prefers-color-scheme/, `${file}: no light and dark switching`);

  const lightFiles = FIGURES.map((figure) => `${figure}.svg`);
  for (const src of [...htmlImages(text), ...markdownImages(text)]) {
    const path = src.split(/[?#]/, 1)[0].toLowerCase();
    const name = path.split("/").at(-1);
    assert.doesNotMatch(path, /(?:^|\/)assets\/figures(?:\/|$)/, `${file}: shared figure ${src}`);
    assert.ok(!lightFiles.includes(name) && !/-light\.(svg|png|jpe?g|gif|webp|avif)$/.test(name),
      `${file}: light figure ${src}`);
  }
}

function* htmlImages(text) {
  for (const [tag] of text.matchAll(/<img\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi)) {
    const attributes = tag.matchAll(/\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g);
    for (const [, key, quoted, singleQuoted, bare] of attributes) {
      if (key.toLowerCase() === "src") yield quoted ?? singleQuoted ?? bare;
    }
  }
}

const labelKey = (label) => label.trim().replace(/\s+/g, " ").toLowerCase();

function* markdownImages(text) {
  const references = new Map();
  for (const [, label, bracketed, bare] of text.matchAll(/^ {0,3}\[([^\]\n]+)\]:\s*(?:<([^>\n]+)>|(\S+))/gm)) {
    const key = labelKey(label);
    if (!references.has(key)) references.set(key, bracketed ?? bare);
  }
  // A destination follows the alt text in parentheses, or comes from a named reference.
  const images = /!\[((?:\\.|[^\[\]\\]|\[[^\]]*\])*)\](?:\(\s*(?:<([^>\n]+)>|([^\s)]+))|\[([^\]]*)\])?/g;
  for (const [, alt, bracketed, bare, label] of text.matchAll(images)) {
    const src = bracketed ?? bare ?? references.get(labelKey(label || alt));
    if (src) yield src;
  }
}

for (const page of PAGES) {
  test(`AC-956-2: WHEN ${page.file} shows a figure THEN it is the dark file, with no light alternative`, () => {
    assertDarkFigures(read(page.file), page);
  });
}

test("AC-956-2: rejects extra light and shared figures in HTML and Markdown images", () => {
  for (const page of PAGES) {
    for (const image of [
      `![Review lanes](${page.prefix}assets/figures/onrails-review-lanes-light.svg)`,
      `![Review lanes](<${page.prefix}assets/figures/onrails-review-lanes-dark.svg> "Lanes")`,
      `![Review lanes][lanes]\n\n[lanes]: ${page.prefix}assets/figures/onrails-review-lanes-light.svg`,
      `![Lanes][]\n\n[lanes]: ${page.prefix}assets/figures/onrails-review-lanes-dark.svg`,
      `![Lanes]\n\n[lanes]: ${page.prefix}assets/figures/onrails-review-lanes.svg`,
      `<img src='${page.prefix}assets/figures/onrails-review-lanes-dark.svg' alt="Lanes">`,
      `<IMG SRC=${page.prefix}assets/figures/onrails-review-lanes-light.svg alt="Lanes">`,
      `![Light](${page.prefix}assets/how-it-works.svg)`,
      '<img src="https://example.com/diagram-light.svg">',
    ]) {
      assert.throws(() => assertDarkFigures(`${read(page.file)}\n\n${image}\n`, page),
        { code: "ERR_ASSERTION" }, image);
    }
  }
});

test("AC-956-2: treats the dot in a figure filename literally", () => {
  for (const page of PAGES) {
    assert.doesNotThrow(() => assertDarkFigures(`${read(page.file)}\n\nSee assets/bannerXsvg.\n`, page));
  }
});

test("AC-956-3: WHEN the npm README is read THEN it is exactly what the generator builds from README.md", () => {
  assert.equal(read("cli/README.md"), build());
});
