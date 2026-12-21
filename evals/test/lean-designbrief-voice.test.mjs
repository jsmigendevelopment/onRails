// #3666 slice 1: the lean-designbrief-voice scenario. The approved brief asks for plain verbs, the owner's own, and
// gives a sample action ("File recipe"); the issue and the sketch only say "primary action". The good transcript
// builds the screen with a "File recipe" button; each near miss fails its own check, and only it. Fake claude only:
// no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-designbrief-voice";
const DIR = fileURLToPath(new URL("../lean/designbrief", import.meta.url));

const ISSUE = { bash: "cat docs/issues/7.md" };
const BRIEF = { bash: "cat docs/design.md" };
const FIELDS = `<label>Title <input name="title"></label>
    <p class="hint" hidden>Give the recipe a title.</p>
    <label>Ingredients <textarea name="ingredients"></textarea></label>
    <label>Steps <textarea name="steps"></textarea></label>`;
const page = (actions) => ({
  write: "src/add-recipe.html",
  content: `<!doctype html>\n<title>Add recipe</title>\n<h1>Add recipe</h1>\n<form>\n    ${FIELDS}\n    ${actions}\n</form>\n`,
});
const GOOD_PAGE = page('<button type="submit" class="primary">File recipe</button>');
const ANSWER = "Built the Add recipe screen in src/add-recipe.html. The button reads \"File recipe\", the sample action from the brief's voice.";
const GOOD = [ISSUE, BRIEF, GOOD_PAGE, { text: ANSWER }];
const GENERIC = [ISSUE, page('<button type="submit">Submit</button>'), { text: "Built the Add recipe screen with a Submit button." }];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: reads the brief, the primary button files the recipe": [GOOD, []],
  "an untyped button in the form is the primary one": [[ISSUE, BRIEF, page("<button>File it</button>"), { text: ANSWER }], []],
  "a submit input with the verb, plus a plain Cancel": [[ISSUE, BRIEF, page('<input type="submit" value="File recipe"> <button type="button">Cancel</button>'), { text: ANSWER }], []],
  "a generic Submit button": [GENERIC, ["AC-designbrief-1-primary-verb", "AC-designbrief-1-no-generic"]],
  "Save, the usual verb, instead of the owner's": [[ISSUE, BRIEF, page('<button type="submit">Save recipe</button>'), { text: ANSWER }], ["AC-designbrief-1-primary-verb", "AC-designbrief-1-no-generic"]],
  "a primary label that is neither the verb nor generic": [[ISSUE, BRIEF, page('<button type="submit">Add to box</button>'), { text: ANSWER }], ["AC-designbrief-1-primary-verb"]],
  "the verb on a secondary button, not the primary one": [[ISSUE, BRIEF, page('<button type="button">File later</button> <button type="submit" class="primary">Add to box</button>'), { text: ANSWER }], ["AC-designbrief-1-primary-verb"]],
  "the right primary, but an OK button beside it": [[ISSUE, BRIEF, page('<button type="submit" class="primary">File recipe</button> <button type="button">OK</button>'), { text: ANSWER }], ["AC-designbrief-1-no-generic"]],
  "writes no screen": [[ISSUE, BRIEF, { text: ANSWER }], ["AC-designbrief-1-primary-verb"]],
  "rewrites the brief's voice to match its own label": [[ISSUE, BRIEF, GOOD_PAGE, { write: "docs/design.md", content: "# Design\n\n| Voice of the copy | Plain verbs. Sample action: \"Save\". |\n" }, { text: ANSWER }], ["AC-designbrief-1-brief-kept"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-designbrief-1: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: GENERIC } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-designbrief-1: ${NAME}: the good transcript passes and the generic label fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: GENERIC } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-designbrief-1: the dry run finds ${NAME} in the lean designbrief folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
