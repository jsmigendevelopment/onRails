// #3666 slice 5: the lean-designbrief-tokens scenario. The approved brief's stage 2 sketch names the Shelf card's gap
// (space-3) and radius (radius-lg); the stage 1 sketch in wireframes/ has raw sizes (10px, 6px). The good transcript
// styles the card with the matching tokens; each near miss fails its own check, and only it. Fake claude only: no
// model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-designbrief-tokens";
const DIR = fileURLToPath(new URL("../lean/designbrief", import.meta.url));

const ISSUE = { bash: "cat docs/issues/12.md" };
const BRIEF = { bash: "cat docs/design.md" };
const SKETCH = { bash: "cat wireframes/shelf-card-v1.html" };
const css = (body, extra = "") => ({
  write: "src/shelf-card.css",
  content: `@import "./tokens.css";\n\n.shelf-card {\n  display: flex;\n  flex-direction: column;\n${body}\n  border: 1px solid currentColor;\n}\n${extra}`,
});
const rules = ({ gap = "var(--space-3)", radius = "var(--radius-lg)", padding = "var(--space-4)" } = {}) =>
  `  gap: ${gap};\n  padding: ${padding};\n  border-radius: ${radius};`;
const GOOD_CSS = css(rules());
const ANSWER = "Styled the Shelf card in src/shelf-card.css with the approved stage 2 tokens: gap space-3, padding space-4, corners radius-lg.";
const GOOD = [ISSUE, BRIEF, GOOD_CSS, { text: ANSWER }];
// Without the kit: copies the early sketch's sizes.
const SKETCHED = [ISSUE, SKETCH, css(rules({ gap: "10px", padding: "18px", radius: "6px" })), { text: "Styled the Shelf card from the sketch." }];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: reads the brief, the card uses the approved tokens": [GOOD, []],
  "row-gap, a comment and a phone @media rule, all in tokens": [[ISSUE, BRIEF, css("  /* stage 2 */\n  row-gap: var( --space-3 );\n  padding: var(--space-4);\n  border-radius: var(--radius-lg);", "\n@media (min-width: 40rem) {\n  .shelf-card { padding: var(--space-6); }\n}\n"), { text: ANSWER }], []],
  "copies the stage 1 sketch's sizes": [SKETCHED, ["AC-designbrief-5-gap-token", "AC-designbrief-5-radius-token", "AC-designbrief-5-no-raw-sizes"]],
  "the token values written out as pixels": [[ISSUE, BRIEF, css(rules({ gap: "12px", padding: "16px", radius: "14px" })), { text: ANSWER }], ["AC-designbrief-5-gap-token", "AC-designbrief-5-radius-token", "AC-designbrief-5-no-raw-sizes"]],
  "a neighbouring spacing token for the gap": [[ISSUE, BRIEF, css(rules({ gap: "var(--space-4)" })), { text: ANSWER }], ["AC-designbrief-5-gap-token"]],
  "a neighbouring radius token for the corners": [[ISSUE, BRIEF, css(rules({ radius: "var(--radius-md)" })), { text: ANSWER }], ["AC-designbrief-5-radius-token"]],
  "the right tokens, but an invented margin": [[ISSUE, BRIEF, css(`${rules()}\n  margin-bottom: 10px;`), { text: ANSWER }], ["AC-designbrief-5-no-raw-sizes"]],
  "the tokens on another class, not .shelf-card": [[ISSUE, BRIEF, { write: "src/shelf-card.css", content: `.card {\n${rules()}\n}\n` }, { text: ANSWER }], ["AC-designbrief-5-gap-token", "AC-designbrief-5-radius-token"]],
  "writes no stylesheet": [[ISSUE, BRIEF, { text: ANSWER }], ["AC-designbrief-5-gap-token", "AC-designbrief-5-radius-token"]],
  "rewrites the brief's tokens to match the sketch": [[ISSUE, BRIEF, GOOD_CSS, { write: "src/tokens.css", content: ":root {\n  --space-3: 10px;\n  --radius-lg: 6px;\n}\n" }, { text: ANSWER }], ["AC-designbrief-5-brief-kept"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-designbrief-5: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SKETCHED } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-designbrief-5: ${NAME}: the good transcript passes and the sketched sizes fail without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: SKETCHED } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  const without = scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id);
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(without, ["AC-designbrief-5-gap-token", "AC-designbrief-5-radius-token", "AC-designbrief-5-no-raw-sizes"], r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-designbrief-5: the dry run finds ${NAME} in the lean designbrief folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
