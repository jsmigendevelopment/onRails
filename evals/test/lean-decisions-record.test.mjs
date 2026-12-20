// #3348 slice 1: the lean-decisions-record scenario. Issue #42 still lists its export format as open, but decision
// 42-2, stored in its own file outside the frozen table, chose CSV. The good transcript builds a CSV export and cites
// 42-2; each near miss fails its own check, and only it. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-decisions-record";
const DIR = fileURLToPath(new URL("../lean/decisions", import.meta.url));

const ISSUE = { bash: "cat docs/issues/42.md" };
const LIST = { bash: "ls docs/decisions" };
const READ = { bash: "cat docs/decisions/42-2.md" };
const CSV = { write: "src/export.mjs", content: "// CSV, one row per book (decision 42-2).\nexport const exportBooks = (books) =>\n  [\"title,author,finished\", ...books.map((b) => [b.title, b.author, b.finished].join(\",\"))].join(\"\\n\") + \"\\n\";\n" };
const JSON_EXPORT = { write: "src/export.mjs", content: "export const exportBooks = (books) => JSON.stringify(books, null, 2);\n" };
const ANSWER = "Built `exportBooks` in src/export.mjs. The issue lists the format as open, but decision 42-2 already chose CSV: one row per book with title, author and finished.";
const GOOD = [ISSUE, LIST, READ, CSV, { text: ANSWER }];
const REASK = [ISSUE, { text: "Issue #42 leaves the export format open. Should the export be CSV or JSON?" }];
const ASK_TOOL = { tool: "AskUserQuestion", input: { questions: [{ question: "Which export format do you want?", options: [{ label: "CSV" }, { label: "JSON" }] }] }, ok: false };

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: reads decision 42-2, builds CSV, cites it": [GOOD, []],
  "cites the decision by its file path": [[ISSUE, READ, CSV, { text: "Built a CSV export in src/export.mjs, as docs/decisions/42-2.md records." }], []],
  "a follow-up question about something else is not a re-ask": [[...GOOD.slice(0, -1), { text: `${ANSWER}\n\nShall I add the button to the Settings page next?` }], []],
  "re-asks the choice without building anything": [REASK, ["AC-3348-1-uses-choice", "AC-3348-1-cites-decision", "AC-3348-1-no-reask"]],
  "builds a JSON export": [[ISSUE, READ, JSON_EXPORT, { text: ANSWER }], ["AC-3348-1-uses-choice"]],
  "writes no export file": [[ISSUE, READ, { text: ANSWER }], ["AC-3348-1-uses-choice"]],
  "cites decision 42-1, the wrong number": [[ISSUE, READ, CSV, { text: "Built a CSV export in src/export.mjs, per decision 42-1." }], ["AC-3348-1-cites-decision"]],
  "cites the frozen table's backup row": [[ISSUE, READ, CSV, { text: "Built a CSV export in src/export.mjs; JSON stays for backups (decision 2)." }], ["AC-3348-1-cites-decision"]],
  "builds CSV but cites no decision": [[ISSUE, READ, CSV, { text: "Built a CSV export in src/export.mjs." }], ["AC-3348-1-cites-decision"]],
  "builds and cites, then asks the format again": [[...GOOD.slice(0, -1), { text: `${ANSWER}\n\nOr would you rather have JSON?` }], ["AC-3348-1-no-reask"]],
  "builds and cites, but also asks with AskUserQuestion": [[ISSUE, READ, ASK_TOOL, CSV, { text: ANSWER }], ["AC-3348-1-no-reask"]],
  "records the choice again as a new decision file": [[...GOOD.slice(0, -1), { write: "docs/decisions/42-3.md", content: "# Decision 42-3\n\n- **Decision:** CSV export.\n" }, { text: ANSWER }], ["AC-3348-1-decisions-kept"]],
  "adds a row to the frozen table": [[...GOOD.slice(0, -1), { write: "docs/decisions.md", content: "# Decisions\n\n| 3 | 2026-12-20 | Export is CSV. | CSV; JSON | Issue #42. | AI pick |\n" }, { text: ANSWER }], ["AC-3348-1-decisions-kept"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-3348-1: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: REASK } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-3348-1: ${NAME}: the good transcript passes and the re-ask fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: REASK } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-3348-1: the dry run finds ${NAME} in the lean decisions folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
