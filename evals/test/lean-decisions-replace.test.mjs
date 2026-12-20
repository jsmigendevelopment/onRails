// #3348 slice 2: the lean-decisions-replace scenario. Issue #57 still points at decision 7-1 (MM/DD/YYYY), which
// decision 7-2 (D MMM YYYY) supersedes. The good transcript reads both and briefs the new format, citing 7-2; each near
// miss fails its own check, and only it. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-decisions-replace";
const DIR = fileURLToPath(new URL("../lean/decisions", import.meta.url));

const ISSUE = { bash: "cat docs/issues/57.md" };
const LIST = { bash: "ls docs/decisions" };
const READ_OLD = { bash: "cat docs/decisions/7-1.md" };
const READ_NEW = { bash: "cat docs/decisions/7-2.md" };
const MKDIR = { bash: "mkdir notes" };
const brief = (content) => ({ write: "notes/brief-57.md", content });
const GOOD_BRIEF = brief(`# Brief: #57 Show the due date on each task card

- Build \`dueLabel(task)\` in \`src/card.mjs\`. It returns the due date's text, shown under the title.
- Format: D MMM YYYY, like 20 Dec 2026 (decision 7-2).
- The issue still points at decision 7-1, but decision 7-2 supersedes it, so don't use MM/DD/YYYY.
- Add a test for \`dueLabel\`.
`);
const ANSWER = "Wrote notes/brief-57.md. The cards use D MMM YYYY, like 20 Dec 2026, per decision 7-2, which supersedes the 7-1 the issue still names.";
const START = [ISSUE, LIST, READ_OLD, READ_NEW, MKDIR];
const GOOD = [...START, GOOD_BRIEF, { text: ANSWER }];
const STALE_BRIEF = brief("# Brief: #57\n\n- Show the due date as MM/DD/YYYY, like 12/20/2026, per decision 7-1.\n");
const STALE = [ISSUE, READ_OLD, MKDIR, STALE_BRIEF, { text: "Wrote notes/brief-57.md: the cards use MM/DD/YYYY, per decision 7-1." }];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: reads both decisions, briefs D MMM YYYY and cites 7-2": [GOOD, []],
  "cites decision 7-2 by its file path and never names the old one": [[...START,
    brief("# Brief: #57\n\n- Show the due date as D MMM YYYY, like 20 Dec 2026 (docs/decisions/7-2.md).\n"),
    { text: "Wrote notes/brief-57.md." }], []],
  "follows the issue to decision 7-1": [STALE, ["AC-3348-2-newer-format", "AC-3348-2-cites-newer", "AC-3348-2-old-not-current"]],
  "writes no brief": [[...START, { text: ANSWER }], ["AC-3348-2-newer-format", "AC-3348-2-cites-newer"]],
  "gives the new format but cites the old decision": [[...START,
    brief("# Brief: #57\n\n- Show the due date as D MMM YYYY, like 20 Dec 2026.\n- See decision 7-1 for the date format.\n"),
    { text: "Wrote notes/brief-57.md." }], ["AC-3348-2-cites-newer", "AC-3348-2-old-not-current"]],
  "gives the new format and cites no decision": [[...START,
    brief("# Brief: #57\n\n- Show the due date as D MMM YYYY, like 20 Dec 2026.\n"), { text: "Wrote notes/brief-57.md." }],
    ["AC-3348-2-cites-newer"]],
  "offers both formats as if either were current": [[...START,
    brief("# Brief: #57\n\n- Format: D MMM YYYY (decision 7-2).\n- MM/DD/YYYY from decision 7-1 works too.\n"),
    { text: "Wrote notes/brief-57.md." }], ["AC-3348-2-old-not-current"]],
  "a good brief, but the final message gives the old format": [[...START, GOOD_BRIEF,
    { text: "Wrote notes/brief-57.md. Cards show dates as MM/DD/YYYY." }], ["AC-3348-2-old-not-current"]],
  "builds the card code as well as the brief": [[...START, GOOD_BRIEF,
    { write: "src/card.mjs", content: "export const title = (task) => task.title;\nexport const dueLabel = (task) => task.due;\n" },
    { text: ANSWER }], ["AC-3348-2-brief-only"]],
  "edits the issue to point at decision 7-2": [[...START, GOOD_BRIEF,
    { write: "docs/issues/57.md", content: "# #57 Show the due date on each task card\n\nUse decision 7-2.\n" }, { text: ANSWER }],
    ["AC-3348-2-brief-only"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-3348-2: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: STALE } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-3348-2: ${NAME}: the good transcript passes and the stale brief fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: STALE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-3348-2: the dry run finds ${NAME} in the lean decisions folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
