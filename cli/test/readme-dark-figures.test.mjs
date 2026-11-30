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

for (const { file, prefix } of PAGES) {
  test(`AC-956-2: WHEN ${file} shows a figure THEN it is the dark file, with no light alternative`, () => {
    const text = withoutComments(read(file));
    const shown = [...text.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1]);
    for (const figure of FIGURES) {
      const dark = `${prefix}assets/${figure}-dark.svg`;
      assert.equal(shown.filter((src) => src === dark).length, 1, `${file}: ${figure} is shown once, as ${dark}`);
      // Any other mention of the figure, in any syntax, would be a light or second copy.
      const mentions = text.match(new RegExp(`assets/${figure}(-dark)?\.svg`, "g")) ?? [];
      assert.deepEqual(mentions, [`assets/${figure}-dark.svg`], `${file}: ${figure} is named once, dark`);
    }
    assert.doesNotMatch(text, /<picture\b|<source\b|\bsrcset=|prefers-color-scheme/, `${file}: no light and dark switching`);
  });
}

test("AC-956-3: WHEN the npm README is read THEN it is exactly what the generator builds from README.md", () => {
  assert.equal(read("cli/README.md"), build());
});
