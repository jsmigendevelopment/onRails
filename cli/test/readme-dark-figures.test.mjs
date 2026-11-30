// The owner wants the README figures shown in their dark versions everywhere, npm included (#956).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");
const FIGURES = ["banner", "how-it-works", "tracer-bullet-pyramid", "cheat-sheet"];
const README_FILES = ["README.md", "cli/README.md"];

for (const file of README_FILES) {
  test(`AC-956-2: WHEN ${file} shows a figure THEN it is the dark file, with no light switch`, () => {
    const text = read(file);
    const sources = [...text.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1]);
    for (const figure of FIGURES) {
      const shown = sources.filter((src) => new RegExp(`/?assets/${figure}(-dark)?\.svg$`).test(src));
      assert.equal(shown.length, 1, `${file}: ${figure} is shown once`);
      assert.match(shown[0], /-dark\.svg$/, `${file}: ${figure} is the dark file`);
    }
    assert.doesNotMatch(text, /<picture\b|<source\b|prefers-color-scheme/, `${file}: no light and dark switching`);
  });
}
