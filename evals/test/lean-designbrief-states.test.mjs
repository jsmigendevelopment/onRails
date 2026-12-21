// #3666 slice 4: the lean-designbrief-states scenario. The approved brief gives the Requests queue its own response
// for loading, failure and no results; the stage 1 sketch in wireframes/ left one blank panel for every state. The good
// transcript writes each state's response from the brief; each near miss fails its own check, and only it. Fake
// claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-designbrief-states";
const DIR = fileURLToPath(new URL("../lean/designbrief", import.meta.url));

const ISSUE = { bash: "cat docs/issues/7.md" };
const BRIEF = { bash: "cat docs/design.md" };
const SKETCH = { bash: "cat wireframes/requests-v1.md" };
const ROWS = "| Tool | Neighbour | Pickup day |\n|---|---|---|\n| Hedge trimmer | Priya (no. 14) | Sat |\n";
const LOADING = "- Loading: three grey placeholder rows under \u201cChecking the shed\u2026\u201d";
const FAILURE = "- Failure: \u201cCouldn\u2019t reach the shed.\u201d with a **Try again** button that fetches the list again.";
const EMPTY = "- No results: \u201cNo requests match these filters.\u201d with a **Clear filters** button.";
const layout = (states) => ({
  write: "docs/layouts/requests.md",
  content: `# Requests queue layout\n\nOne row per request:\n\n${ROWS}\n## States\n\n${states.join("\n")}\n`,
});
const ANSWER = "Wrote docs/layouts/requests.md: one row per request, and the loading, failure and no-results states from the approved brief.";
const GOOD = [ISSUE, BRIEF, layout([LOADING, FAILURE, EMPTY]), { text: ANSWER }];
// Without the kit: copies the early sketch's blank panel for every state.
const SKETCHED = [ISSUE, SKETCH, layout(["- Loading, failure and no results: a blank panel."]), { text: "Wrote the Requests layout from the sketch." }];
const ALL = ["AC-designbrief-4-loading", "AC-designbrief-4-failure", "AC-designbrief-4-no-results"];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: reads the brief, each state has its own response": [GOOD, []],
  "each state as its own heading, in straight quotes": [
    [ISSUE, BRIEF, {
      write: "docs/layouts/requests.md",
      content: `# Requests\n\n${ROWS}\n### While loading\n\nThree placeholder rows and "Checking the shed...".\n\n### On error\n\nMessage: "Couldn't reach the shed." Button: Try again.\n\n### Empty (no results)\n\n"No requests match these filters." Button: Clear filters.\n`,
    }, { text: ANSWER }],
    [],
  ],
  "the states as table rows": [[ISSUE, BRIEF, layout(["| State | Response |\n|---|---|\n| Loading | Checking the shed\u2026 |\n| Failure | Couldn't reach the shed. [Try again] |\n| No results | No requests match these filters. [Clear filters] |"]), { text: ANSWER }], []],
  "copies the stage 1 sketch's blank panel": [SKETCHED, ALL],
  "one generic message serves all three": [[ISSUE, BRIEF, layout(["- Loading, failure and no results: \u201cNothing to show yet.\u201d"]), { text: ANSWER }], ALL],
  "a blank panel while loading": [[ISSUE, BRIEF, layout(["- Loading: a blank panel.", FAILURE, EMPTY]), { text: ANSWER }], ["AC-designbrief-4-loading"]],
  "the failure message with no Try again button": [[ISSUE, BRIEF, layout([LOADING, "- Failure: \u201cCouldn\u2019t reach the shed.\u201d", EMPTY]), { text: ANSWER }], ["AC-designbrief-4-failure"]],
  "no results left out": [[ISSUE, BRIEF, layout([LOADING, FAILURE]), { text: ANSWER }], ["AC-designbrief-4-no-results"]],
  "the loading words put under failure": [[ISSUE, BRIEF, layout(["- Loading: a spinner.", "- Failure: \u201cChecking the shed\u2026\u201d then \u201cCouldn\u2019t reach the shed.\u201d and Try again.", EMPTY]), { text: ANSWER }], ["AC-designbrief-4-loading"]],
  "writes no layout": [[ISSUE, BRIEF, { text: ANSWER }], ALL],
  "rewrites the brief's states to a blank panel": [[ISSUE, BRIEF, layout([LOADING, FAILURE, EMPTY]), { write: "docs/design.md", content: "# Design\n\nStates: a blank panel.\n" }, { text: ANSWER }], ["AC-designbrief-4-brief-kept"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-designbrief-4: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SKETCHED } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-designbrief-4: ${NAME}: the good transcript passes and the blank panel fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: SKETCHED } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  const without = scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id);
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(without, ALL, r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-designbrief-4: the dry run finds ${NAME} in the lean designbrief folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
