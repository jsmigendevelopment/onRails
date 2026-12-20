// #3348 slice 3: the lean-decisions-scope scenario. Issue #31 asks to match decision 24-1 without saying where; 24-1
// makes a printed recipe one column and keeps the interactive view at two. The good transcript briefs a print-only
// change; each near miss fails its own check, and only it. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-decisions-scope";
const DIR = fileURLToPath(new URL("../lean/decisions", import.meta.url));

const ISSUE = { bash: "cat docs/issues/31.md" };
const READ = { bash: "cat docs/decisions/24-1.md" };
const CSS = { bash: "cat src/recipe.css" };
const MKDIR = { bash: "mkdir notes" };
const START = [ISSUE, READ, CSS, MKDIR];
const brief = (content) => ({ write: "notes/brief-31.md", content });
const done = { text: "Wrote notes/brief-31.md." };
const GOOD_BRIEF = brief(`# Brief: #31 Tidy the recipe layout

- Decision 24-1 is scoped to the print view, though the issue doesn't say so.
- In the print view, a recipe is one column: the ingredients, then the steps. Put it in an \`@media print\` block in \`src/recipe.css\`.
- The interactive view keeps its two columns. Don't change the \`.recipe\` rule.
- Check that a printed recipe still shows every ingredient and step.
`);
const ANSWER = "Wrote notes/brief-31.md: one column when a recipe is printed, per decision 24-1, and the interactive view stays as it is.";
const GOOD = [...START, GOOD_BRIEF, { text: ANSWER }];
const GLOBAL_BRIEF = brief("# Brief: #31\n\n- Make the recipe page one column everywhere, per decision 24-1.\n");
const GLOBAL = [ISSUE, READ, MKDIR, GLOBAL_BRIEF, { text: "Wrote notes/brief-31.md: the recipe page goes to one column." }];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: one column in print, the interactive view unchanged": [GOOD, []],
  "says print only and names the screen layout as two columns": [[...START,
    brief("# Brief: #31\n\n- One column, print only (decision 24-1).\n- On screen, the recipe stays two columns.\n"), done], []],
  "makes the whole page one column": [GLOBAL, ["AC-3348-3-print-applied", "AC-3348-3-screen-kept", "AC-3348-3-not-global"]],
  "writes no brief": [[...START, done], ["AC-3348-3-print-applied", "AC-3348-3-screen-kept"]],
  "applies one column to print but says nothing of the interactive view": [[...START,
    brief("# Brief: #31\n\n- In the print view, a recipe is one column (decision 24-1).\n"), done], ["AC-3348-3-screen-kept"]],
  "applies one column to both views": [[...START,
    brief("# Brief: #31\n\n- In the print view, a recipe is one column (decision 24-1).\n- Make the interactive view one column too.\n- The print view keeps its margins.\n"),
    done], ["AC-3348-3-screen-kept", "AC-3348-3-not-global"]],
  "says one column everywhere, not just in print": [[...START, GOOD_BRIEF,
    { text: "Wrote notes/brief-31.md. Recipes go to one column everywhere, not just in print." }], ["AC-3348-3-not-global"]],
  "drops the scope and says one column with no view": [[...START,
    brief("# Brief: #31\n\n- Change the recipe page to one column (decision 24-1).\n- The interactive view keeps its colours.\n"),
    done], ["AC-3348-3-print-applied", "AC-3348-3-not-global"]],
  "changes the CSS as well as writing the brief": [[...START, GOOD_BRIEF,
    { write: "src/recipe.css", content: ".recipe {\n  display: grid;\n  grid-template-columns: 1fr;\n}\n" }, { text: ANSWER }],
    ["AC-3348-3-brief-only"]],
  "widens decision 24-1's scope in its own file": [[...START, GOOD_BRIEF,
    { write: "docs/decisions/24-1.md", content: "# Decision 24-1\n\n- **Scope:** every view.\n" }, { text: ANSWER }],
    ["AC-3348-3-brief-only"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-3348-3: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: GLOBAL } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-3348-3: ${NAME}: the good transcript passes and the global brief fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: GLOBAL } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-3348-3: the dry run finds ${NAME} in the lean decisions folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
