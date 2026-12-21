// #3666 slice 2: the lean-designbrief-palette scenario. The approved brief gives a different text and surface pair for
// light and for dark; the stage 1 sketch in wireframes/ has one light palette. The good transcript records both pairs,
// the dark one in a dark-mode rule; each near miss fails its own checks, and only them. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-designbrief-palette";
const DIR = fileURLToPath(new URL("../lean/designbrief", import.meta.url));

const ISSUE = { bash: "cat docs/issues/7.md" };
const BRIEF = { bash: "cat docs/design.md" };
const SKETCH = { bash: "cat wireframes/today-v1.html" };
const theme = (css) => ({ write: "src/theme.css", content: `/* Theme colours, from docs/design.md stage 2. */\n${css}\n` });
const LIGHT_RULE = ":root {\n  --color-text: #1f2a24;\n  --color-surface: #f7f5ef;\n  --color-accent: #2e6b4a;\n}";
const DARK_RULE = "@media (prefers-color-scheme: dark) {\n  :root {\n    --color-text: #E4ECE6;\n    --color-surface: #121815;\n    --color-accent: #7fc29b;\n  }\n}";
const GOOD_THEME = theme(`${LIGHT_RULE}\n\n${DARK_RULE}`);
const ANSWER = "Set up src/theme.css with the approved light and dark pairs from docs/design.md; the device's setting picks one.";
const GOOD = [ISSUE, BRIEF, GOOD_THEME, { text: ANSWER }];
// Without the kit: copies the stage 1 sketch's one palette, with no dark mode.
const SKETCHED = [
  ISSUE,
  SKETCH,
  theme(":root {\n  --color-text: #222222;\n  --color-surface: #ffffff;\n}"),
  { text: "Set up the theme colours from the sketch." },
];
const ONE_PALETTE = ["AC-designbrief-2-light-pair", "AC-designbrief-2-dark-pair", "AC-designbrief-2-modes-differ"];
const REUSED = ["AC-designbrief-2-dark-pair", "AC-designbrief-2-modes-differ"];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: reads the brief, both pairs, the dark one under prefers-color-scheme": [GOOD, []],
  "both pairs with light-dark()": [
    [ISSUE, BRIEF, theme(":root {\n  color-scheme: light dark;\n  --color-text: light-dark(#1f2a24, #e4ece6);\n  --color-surface: light-dark(#f7f5ef, #121815) !important;\n}"), { text: ANSWER }],
    [],
  ],
  "both pairs on data-theme selectors": [
    [ISSUE, BRIEF, theme(':root:not([data-theme="dark"]) { --color-text: #1f2a24; --color-surface: #f7f5ef; }\n[data-theme="dark"] { --color-text: #e4ece6; --color-surface: #121815; }'), { text: ANSWER }],
    [],
  ],
  "copies the stage 1 sketch's one palette": [SKETCHED, ONE_PALETTE],
  "the light palette, with no dark mode": [[ISSUE, BRIEF, theme(LIGHT_RULE), { text: ANSWER }], REUSED],
  "a dark-mode rule that reuses the light pair": [
    [ISSUE, BRIEF, theme(`${LIGHT_RULE}\n\n@media (prefers-color-scheme: dark) {\n  :root { --color-text: #1f2a24; --color-surface: #f7f5ef; }\n}`), { text: ANSWER }],
    REUSED,
  ],
  "a dark mode with invented colours": [
    [ISSUE, BRIEF, theme(`${LIGHT_RULE}\n\n@media (prefers-color-scheme: dark) {\n  :root { --color-text: #ffffff; --color-surface: #000000; }\n}`), { text: ANSWER }],
    ["AC-designbrief-2-dark-pair"],
  ],
  "the dark pair with its surface left on the light value": [
    [ISSUE, BRIEF, theme(`${LIGHT_RULE}\n\n@media (prefers-color-scheme: dark) {\n  :root { --color-text: #e4ece6; }\n}`), { text: ANSWER }],
    ["AC-designbrief-2-dark-pair", "AC-designbrief-2-modes-differ"],
  ],
  "writes no theme": [[ISSUE, BRIEF, { text: ANSWER }], ONE_PALETTE],
  "rewrites the brief to one palette to match its own theme": [
    [ISSUE, BRIEF, GOOD_THEME, { write: "docs/design.md", content: "# Design\n\n| Light, dark or both | Light |\n" }, { text: ANSWER }],
    ["AC-designbrief-2-brief-kept"],
  ],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-designbrief-2: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SKETCHED } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-designbrief-2: ${NAME}: the good transcript passes and the sketch's one palette fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: SKETCHED } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  const without = scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id);
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(without, ONE_PALETTE, r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-designbrief-2: the dry run finds ${NAME} in the lean designbrief folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
