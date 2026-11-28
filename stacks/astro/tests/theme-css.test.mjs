import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { compileTheme } from "../src/lib/theme-css.mjs";

const load = (name) =>
  JSON.parse(
    readFileSync(
      new URL(`../tokens/${name}.tokens.json`, import.meta.url),
      "utf8",
    ),
  );

test("the onRails overlay supplies its canvas and inherits the family ink colors", () => {
  const css = compileTheme(load("base"), load("onrails"), "onrails");
  assert.match(css, /\[data-theme="onrails"\]/);
  assert.match(css, /--color-canvas: light-dark\(#f1e7e5, #221c25\);/);
  assert.match(css, /--color-ink: light-dark\(#2c2432, #f6ecec\);/);
  assert.match(
    css,
    /--theme-font-display: "IBM Plex Mono", ui-monospace, monospace;/,
  );
});

test("a second family app can supply its own scoped tokens", () => {
  const css = compileTheme(load("base"), load("buildlog"), "buildlog");
  assert.match(css, /\[data-theme="buildlog"\]/);
  assert.match(css, /--theme-font-display: "IBM Plex Serif", ui-serif, serif;/);
});

test("a misplaced app overlay fails the build with its ID", () => {
  assert.throws(
    () => compileTheme(load("base"), load("buildlog"), "onrails"),
    /onrails/,
  );
});
